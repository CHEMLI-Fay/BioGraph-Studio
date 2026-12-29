import {
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  HemisphereLight,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  PointLight,
  Raycaster,
  Scene,
  SphereGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

import { LABEL_STYLES } from '../../core/labels';
import { SceneGraph, SceneNode } from './scene-graph';

/** Pointer travel, in pixels, beyond which a press is a rotation rather than a click. */
const CLICK_TOLERANCE = 4;
/** Distance between two shells of the layout, in scene units. */
const SHELL = 1;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

/**
 * Places the entities on concentric shells, one per distance from the starting entity, each
 * spread evenly over its sphere. Sorting a shell by type before spreading it puts entities of
 * the same kind side by side, so the colours form arcs instead of speckle.
 */
function layout(nodes: SceneNode[]): { places: Vector3[]; reach: number } {
  const shells = new Map<number, number[]>();
  nodes.forEach((node, index) => {
    const shell = shells.get(node.depth);
    if (shell) {
      shell.push(index);
    } else {
      shells.set(node.depth, [index]);
    }
  });
  const places: Vector3[] = nodes.map(() => new Vector3());
  let reach = SHELL;
  for (const [depth, indices] of shells) {
    if (depth === 0) {
      indices.forEach((index, rank) => places[index].set(rank * 0.3, 0, 0));
      continue;
    }
    indices.sort(
      (a, b) =>
        nodes[a].label.localeCompare(nodes[b].label) || nodes[a].name.localeCompare(nodes[b].name),
    );
    const count = indices.length;
    // A crowded shell is pushed out, so its entities keep room between them.
    const radius = depth * SHELL * Math.max(1, Math.sqrt(count / 10));
    reach = Math.max(reach, radius);
    indices.forEach((index, rank) => {
      // A Fibonacci sphere: evenly spaced points, with a turn per shell so they do not align.
      const y = count === 1 ? 0 : 1 - (2 * rank) / (count - 1);
      const ring = Math.sqrt(Math.max(1 - y * y, 0));
      const angle = GOLDEN_ANGLE * rank + depth;
      places[index].set(
        radius * ring * Math.cos(angle),
        radius * y * 0.8,
        radius * ring * Math.sin(angle),
      );
    });
  }
  return { places, reach };
}

/**
 * The same graph in space: entities as spheres on shells by distance from the starting one,
 * relationships as lines, and the colours of the two-dimensional canvas. It turns by itself
 * until the first touch, then follows the pointer; a frame is drawn only when something
 * changes, so a still scene costs nothing. Hovering names an entity, clicking selects it and
 * a double click expands it, exactly as on the canvas.
 */
@Component({
  selector: 'app-graph-scene',
  imports: [TranslocoDirective],
  template: `
    <ng-container *transloco="let t">
      <canvas
        #canvas
        role="img"
        [attr.aria-label]="t('explorer.scene.canvas')"
        [style.cursor]="hovered() ? 'pointer' : 'grab'"
        (pointerdown)="press($event)"
        (pointermove)="hover($event)"
        (pointerleave)="hovered.set(null)"
        (click)="pick($event)"
        (dblclick)="open($event)"
      ></canvas>
      @if (hovered(); as hit) {
        <span class="name" [style.left.px]="hit.x" [style.top.px]="hit.y">
          <span class="swatch" [style.background]="styles[hit.node.label].color"></span>
          {{ hit.node.name }}
        </span>
      }
    </ng-container>
  `,
  styles: `
    :host {
      position: relative;
      display: block;
      min-height: 0;
    }

    canvas {
      display: block;
      width: 100%;
      height: 100%;
      touch-action: none;
    }

    .name {
      position: absolute;
      display: flex;
      align-items: center;
      gap: 7px;
      max-width: 260px;
      padding: 4px 9px;
      border: 1px solid var(--border);
      border-radius: var(--radius-sm, 6px);
      background: var(--surface-raised);
      box-shadow: var(--shadow-sm);
      color: var(--text);
      font-size: var(--text-sm);
      font-weight: 550;
      pointer-events: none;
      white-space: nowrap;
    }

    .swatch {
      width: 9px;
      height: 9px;
      border-radius: 50%;
    }
  `,
})
export class GraphScene {
  readonly graph = input.required<SceneGraph>();
  /** The entity the inspector is showing, lit up here too. */
  readonly selected = input<string | null>(null);
  readonly dark = input(false);
  /** Reduced motion: the scene then waits for the pointer instead of turning. */
  readonly still = input(false);

  readonly picked = output<string>();
  readonly opened = output<string>();
  /** WebGL could not start; the explorer goes back to its canvas. */
  readonly unavailable = output<void>();

  protected readonly styles = LABEL_STYLES;
  protected readonly hovered = signal<{ node: SceneNode; x: number; y: number } | null>(null);
  private readonly hoveredId = computed(() => this.hovered()?.node.id ?? null);

  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(45, 1, 0.1, 200);
  private readonly raycaster = new Raycaster();
  private readonly sphere = new SphereGeometry(1, 20, 14);
  /** One material per type, shared by its entities, plus one clone for the one selected. */
  private readonly materials = new Map<string, MeshStandardMaterial>();
  private readonly meshes: Mesh[] = [];
  private lines?: LineSegments<BufferGeometry, LineBasicMaterial>;
  private renderer?: WebGLRenderer;
  private controls?: OrbitControls;
  private resizer?: ResizeObserver;
  private frame = 0;
  private spin = 0;
  private started = false;
  private pressedAt = new Vector2();

  constructor() {
    afterNextRender(() => this.setup());
    // The graph changes when an expansion or a filter changes what the canvas shows.
    effect(() => {
      const graph = this.graph();
      if (this.started) {
        this.build(graph);
      }
    });
    effect(() => this.paint(this.selected(), this.hoveredId()));
    inject(DestroyRef).onDestroy(() => this.teardown());
  }

  protected press(event: PointerEvent): void {
    this.pressedAt.set(event.clientX, event.clientY);
  }

  protected hover(event: PointerEvent): void {
    if (event.buttons) {
      return;
    }
    const node = this.nodeAt(event);
    this.hovered.set(node ? { node, x: event.offsetX + 14, y: event.offsetY + 14 } : null);
  }

  protected pick(event: MouseEvent): void {
    const node = this.clicked(event);
    if (node) {
      this.picked.emit(node.id);
    }
  }

  protected open(event: MouseEvent): void {
    const node = this.clicked(event);
    if (node) {
      this.opened.emit(node.id);
    }
  }

  /** The entity under a click, unless the pointer travelled and the press was a rotation. */
  private clicked(event: MouseEvent): SceneNode | null {
    if (this.pressedAt.distanceTo(new Vector2(event.clientX, event.clientY)) > CLICK_TOLERANCE) {
      return null;
    }
    return this.nodeAt(event);
  }

  private setup(): void {
    const canvas = this.canvas().nativeElement;
    try {
      this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true });
    } catch {
      this.unavailable.emit();
      return;
    }
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));

    this.scene.add(new HemisphereLight(0xffffff, 0x8894b0, 2.2));
    const lamp = new PointLight(0xffffff, 18, 0, 1.8);
    lamp.position.set(3, 4, 5);
    this.scene.add(lamp);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enablePan = false;
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.autoRotateSpeed = 0.9;
    this.controls.addEventListener('change', () => this.render());
    // The scene turns to show it is in space, and hands over at the first touch.
    this.controls.addEventListener('start', () => this.hold());

    this.resizer = new ResizeObserver(() => this.resize());
    this.resizer.observe(this.host);
    this.started = true;
    this.build(this.graph());
  }

  /** Draws the graph given: one sphere per entity, every relationship in a single line mesh. */
  private build(graph: SceneGraph): void {
    const controls = this.controls;
    if (!controls) {
      return;
    }
    this.clear();
    const { places, reach } = layout(graph.nodes);
    const dark = this.dark();
    // The theme changes the hues: the materials already made follow it.
    for (const [label, material] of this.materials) {
      material.color.set(LABEL_STYLES[label]?.hex[dark ? 1 : 0] ?? '#8892a8');
    }
    const strongest = Math.max(...graph.nodes.map((node) => node.importance ?? 0), 1);
    graph.nodes.forEach((node, index) => {
      const mesh = new Mesh(this.sphere, this.materialFor(node.label, dark));
      mesh.position.copy(places[index]);
      mesh.scale.setScalar(this.sizeOf(node, strongest));
      mesh.userData['node'] = node;
      this.scene.add(mesh);
      this.meshes.push(mesh);
    });

    const points = new Float32Array(graph.edges.length * 6);
    graph.edges.forEach(([from, to], index) => {
      places[from].toArray(points, index * 6);
      places[to].toArray(points, index * 6 + 3);
    });
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(points, 3));
    geometry.setAttribute('color', new BufferAttribute(new Float32Array(points.length), 3));
    this.lines = new LineSegments(
      geometry,
      new LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.55 }),
    );
    this.scene.add(this.lines);

    // The camera pulls back far enough for the whole of the outermost shell.
    this.camera.position.set(reach * 0.5, reach * 0.8, reach * 3);
    controls.minDistance = reach * 0.5;
    controls.maxDistance = reach * 8;
    controls.target.set(0, 0, 0);
    controls.autoRotate = !this.still();
    controls.update();
    this.resize();
    this.paint(this.selected(), null);
    if (controls.autoRotate) {
      this.turn();
    }
  }

  /** How large an entity is drawn: by importance, with the starting one always visible. */
  private sizeOf(node: SceneNode, strongest: number): number {
    if (node.depth === 0) {
      return 0.1;
    }
    return 0.045 + 0.045 * Math.sqrt((node.importance ?? 0) / strongest);
  }

  private materialFor(label: string, dark: boolean): MeshStandardMaterial {
    const held = this.materials.get(label);
    if (held) {
      return held;
    }
    const material = new MeshStandardMaterial({
      color: LABEL_STYLES[label]?.hex[dark ? 1 : 0] ?? '#8892a8',
      roughness: 0.42,
      metalness: 0.05,
    });
    this.materials.set(label, material);
    return material;
  }

  /** The entity under the pointer, the nearest one when several line up. */
  private nodeAt(event: MouseEvent): SceneNode | null {
    if (!this.renderer) {
      return null;
    }
    const box = this.canvas().nativeElement.getBoundingClientRect();
    const pointer = new Vector2(
      ((event.clientX - box.left) / box.width) * 2 - 1,
      -((event.clientY - box.top) / box.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(pointer, this.camera);
    const hit = this.raycaster.intersectObjects(this.meshes, false)[0];
    return (hit?.object.userData['node'] as SceneNode | undefined) ?? null;
  }

  /**
   * Lights the entity selected and the one under the pointer, grows the selection, and
   * colours the relationships that reach it so its neighbourhood stands out in the depth.
   */
  private paint(selected: string | null, hovered: string | null): void {
    if (!this.renderer) {
      return;
    }
    const strongest = Math.max(...this.meshes.map((mesh) => this.nodeOf(mesh).importance ?? 0), 1);
    for (const mesh of this.meshes) {
      const node = this.nodeOf(mesh);
      const shared = this.materials.get(node.label);
      if (!shared) {
        continue;
      }
      const lit = node.id === selected || node.id === hovered;
      const material = mesh.material as MeshStandardMaterial;
      // A lit entity gets a material of its own, so the others of its type stay as they are.
      if (lit) {
        const own = material === shared ? shared.clone() : material;
        own.emissive.copy(own.color);
        own.emissiveIntensity = node.id === selected ? 0.55 : 0.3;
        mesh.material = own;
      } else if (material !== shared) {
        material.dispose();
        mesh.material = shared;
      }
      mesh.scale.setScalar(this.sizeOf(node, strongest) * (node.id === selected ? 1.5 : 1));
    }
    this.paintEdges(selected);
    this.render();
  }

  private paintEdges(selected: string | null): void {
    const lines = this.lines;
    if (!lines) {
      return;
    }
    const base = new Color(this.dark() ? 0x55607a : 0xb6bdcc);
    const highlight = new Color(this.dark() ? 0x9887ef : 0x6a4ce2);
    const colors = lines.geometry.getAttribute('color') as BufferAttribute;
    const { nodes, edges } = this.graph();
    edges.forEach(([from, to], index) => {
      const touched =
        selected !== null && (nodes[from].id === selected || nodes[to].id === selected);
      const color = touched ? highlight : base;
      colors.setXYZ(index * 2, color.r, color.g, color.b);
      colors.setXYZ(index * 2 + 1, color.r, color.g, color.b);
    });
    colors.needsUpdate = true;
  }

  private nodeOf(mesh: Mesh): SceneNode {
    return mesh.userData['node'] as SceneNode;
  }

  /** Turns the scene until the pointer takes over. */
  private turn(): void {
    cancelAnimationFrame(this.spin);
    this.spin = requestAnimationFrame(() => {
      if (!this.controls?.autoRotate) {
        return;
      }
      this.controls.update();
      this.renderer?.render(this.scene, this.camera);
      this.turn();
    });
  }

  private hold(): void {
    cancelAnimationFrame(this.spin);
    if (this.controls) {
      this.controls.autoRotate = false;
    }
  }

  private resize(): void {
    const { clientWidth: width, clientHeight: height } = this.host;
    if (!this.renderer || !width || !height) {
      return;
    }
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.render();
  }

  /** Draws one frame at the next animation frame, however many changes asked for it. */
  private render(): void {
    if (!this.renderer || this.controls?.autoRotate) {
      return;
    }
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => {
      this.controls?.update();
      this.renderer?.render(this.scene, this.camera);
    });
  }

  /** Takes the entities and relationships off the scene, keeping the lights and the camera. */
  private clear(): void {
    for (const mesh of this.meshes) {
      const shared = this.materials.get(this.nodeOf(mesh).label);
      if (mesh.material !== shared) {
        (mesh.material as MeshStandardMaterial).dispose();
      }
      this.scene.remove(mesh);
    }
    this.meshes.length = 0;
    if (this.lines) {
      this.scene.remove(this.lines);
      this.lines.geometry.dispose();
      this.lines.material.dispose();
      this.lines = undefined;
    }
  }

  private teardown(): void {
    cancelAnimationFrame(this.frame);
    cancelAnimationFrame(this.spin);
    this.resizer?.disconnect();
    this.controls?.dispose();
    this.clear();
    this.sphere.dispose();
    this.materials.forEach((material) => material.dispose());
    this.renderer?.dispose();
  }
}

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
  BufferGeometry,
  CapsuleGeometry,
  CatmullRomCurve3,
  CylinderGeometry,
  DirectionalLight,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Raycaster,
  Scene,
  SphereGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

import { ORGANS, Part } from './organs';

/** Pointer travel, in pixels, beyond which a press is a rotation rather than a click. */
const CLICK_TOLERANCE = 4;

function geometry(part: Part): BufferGeometry {
  switch (part.shape) {
    case 'sphere':
      return new SphereGeometry(part.radius, 32, 24);
    case 'capsule':
      return new CapsuleGeometry(part.radius, part.length, 8, 24);
    case 'cylinder':
      return new CylinderGeometry(part.radius, part.radius, part.length, 20);
    case 'tube': {
      const curve = new CatmullRomCurve3(part.points.map((point) => new Vector3(...point)));
      return new TubeGeometry(curve, 120, part.radius, 12, false);
    }
  }
}

/**
 * A stylised body in three.js whose organs can be hovered and picked. It draws a frame only
 * when something changes (a rotation, a hover, a selection), so an idle view costs nothing.
 */
@Component({
  selector: 'app-body-scene',
  imports: [TranslocoDirective],
  template: `
    <ng-container *transloco="let t">
      <canvas
        #canvas
        role="img"
        [attr.aria-label]="t('atlas.canvas')"
        [style.cursor]="hovered() ? 'pointer' : 'grab'"
        (pointerdown)="press($event)"
        (pointermove)="hover($event)"
        (pointerleave)="hovered.set(null)"
        (click)="pick($event)"
      ></canvas>
      @if (hovered(); as hover) {
        <span class="label" [style.left.px]="hover.x" [style.top.px]="hover.y">
          {{ t('atlas.organs.' + hover.key) }}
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

    .label {
      position: absolute;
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
  `,
})
export class BodyScene {
  /** The organ to light up, by key. */
  readonly selected = input<string | null>(null);
  readonly picked = output<string>();
  /** WebGL could not start; the page then relies on its list of organs. */
  readonly unavailable = output<void>();

  protected readonly hovered = signal<{ key: string; x: number; y: number } | null>(null);
  private readonly hoveredKey = computed(() => this.hovered()?.key ?? null);

  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(35, 1, 0.05, 20);
  private readonly raycaster = new Raycaster();
  private readonly materials = new Map<string, MeshStandardMaterial>();
  private readonly meshes: Mesh[] = [];
  private renderer?: WebGLRenderer;
  private controls?: OrbitControls;
  private resizer?: ResizeObserver;
  private frame = 0;
  private pressedAt = new Vector2();

  constructor() {
    afterNextRender(() => this.setup());
    effect(() => this.paint(this.selected(), this.hoveredKey()));
    inject(DestroyRef).onDestroy(() => this.teardown());
  }

  protected press(event: PointerEvent): void {
    this.pressedAt.set(event.clientX, event.clientY);
  }

  protected hover(event: PointerEvent): void {
    if (event.buttons) {
      return;
    }
    const key = this.organAt(event);
    this.hovered.set(key ? { key, x: event.offsetX + 14, y: event.offsetY + 14 } : null);
  }

  protected pick(event: MouseEvent): void {
    if (this.pressedAt.distanceTo(new Vector2(event.clientX, event.clientY)) > CLICK_TOLERANCE) {
      return;
    }
    const key = this.organAt(event);
    if (key) {
      this.picked.emit(key);
    }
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

    this.scene.add(new HemisphereLight(0xffffff, 0xb8c0d8, 2.4));
    const sun = new DirectionalLight(0xffffff, 1.8);
    sun.position.set(1.5, 3, 2.5);
    this.scene.add(sun);

    for (const organ of ORGANS) {
      const skin = organ.key === 'skin';
      const material = new MeshStandardMaterial({
        color: organ.color,
        roughness: skin ? 0.35 : 0.55,
        transparent: true,
        opacity: skin ? 0.16 : 1,
        depthWrite: !skin,
      });
      this.materials.set(organ.key, material);
      for (const part of organ.parts) {
        const mesh = new Mesh(geometry(part), material);
        if (part.shape !== 'tube') {
          mesh.position.set(...part.at);
          mesh.rotation.set(...(part.rotate ?? [0, 0, 0]));
          if ('scale' in part && part.scale) {
            mesh.scale.set(...part.scale);
          }
        }
        // The skin is drawn last, over the organs it wraps.
        mesh.renderOrder = skin ? 1 : 0;
        mesh.userData['organ'] = organ.key;
        this.scene.add(mesh);
        this.meshes.push(mesh);
      }
    }

    this.camera.position.set(0.55, 1.3, 2.3);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.target.set(0, 1.12, 0);
    this.controls.enablePan = false;
    this.controls.minDistance = 0.7;
    this.controls.maxDistance = 4;
    this.controls.addEventListener('change', () => this.render());
    this.controls.update();

    this.resizer = new ResizeObserver(() => this.resize());
    this.resizer.observe(this.host);
    this.paint(this.selected(), null);
  }

  /** The organ under the pointer, an inner organ before the skin around it. */
  private organAt(event: MouseEvent): string | null {
    if (!this.renderer) {
      return null;
    }
    const box = this.canvas().nativeElement.getBoundingClientRect();
    const pointer = new Vector2(
      ((event.clientX - box.left) / box.width) * 2 - 1,
      -((event.clientY - box.top) / box.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(pointer, this.camera);
    const hits = this.raycaster.intersectObjects(this.meshes, false);
    const hit = hits.find((item) => item.object.userData['organ'] !== 'skin') ?? hits[0];
    return (hit?.object.userData['organ'] as string | undefined) ?? null;
  }

  /** Lights the selected and hovered organs, and fades the others while one is selected. */
  private paint(selected: string | null, hovered: string | null): void {
    for (const [key, material] of this.materials) {
      const lit = key === selected || key === hovered;
      if (key === 'skin') {
        material.opacity = lit ? 0.3 : 0.16;
        continue;
      }
      material.emissive.set(lit ? material.color : 0x000000);
      material.emissiveIntensity = key === selected ? 0.5 : 0.3;
      material.opacity = selected && !lit ? 0.35 : 1;
    }
    this.render();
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
    if (!this.renderer || this.frame) {
      return;
    }
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.renderer?.render(this.scene, this.camera);
    });
  }

  private teardown(): void {
    cancelAnimationFrame(this.frame);
    this.resizer?.disconnect();
    this.controls?.dispose();
    for (const mesh of this.meshes) {
      mesh.geometry.dispose();
    }
    for (const material of this.materials.values()) {
      material.dispose();
    }
    this.renderer?.dispose();
  }
}

import {
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  effect,
  inject,
  input,
  model,
  output,
} from '@angular/core';
import { HighlightStyle, StreamLanguage, syntaxHighlighting } from '@codemirror/language';
import { cypher } from '@codemirror/legacy-modes/mode/cypher';
import { EditorState, Prec } from '@codemirror/state';
import { EditorView, keymap, placeholder } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { basicSetup } from 'codemirror';

/** Cypher in the colours of the application, readable in both themes. */
const HIGHLIGHT = HighlightStyle.define([
  { tag: tags.keyword, color: 'light-dark(#4338ca, #a5b4fc)', fontWeight: '600' },
  { tag: tags.string, color: 'light-dark(#047857, #6ee7b7)' },
  { tag: tags.number, color: 'light-dark(#b45309, #fcd34d)' },
  { tag: [tags.atom, tags.bool], color: 'light-dark(#b45309, #fcd34d)' },
  { tag: tags.comment, color: 'var(--text-3)', fontStyle: 'italic' },
  { tag: tags.definition(tags.variableName), color: 'light-dark(#0e7490, #67e8f9)' },
  { tag: tags.standard(tags.variableName), color: 'light-dark(#be185d, #f9a8d4)' },
  { tag: tags.punctuation, color: 'var(--text-2)' },
]);

const THEME = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'var(--surface)', color: 'var(--text)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', fontSize: '13.5px', lineHeight: '1.6' },
  '.cm-content': { padding: '10px 0', caretColor: 'var(--accent)' },
  '.cm-gutters': {
    border: 'none',
    backgroundColor: 'var(--surface-sunken)',
    color: 'var(--text-3)',
  },
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'transparent' },
  '&.cm-focused .cm-activeLine': { backgroundColor: 'var(--accent-soft)' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': {
    backgroundColor: 'light-dark(rgb(79 70 229 / 18%), rgb(139 143 249 / 28%))',
  },
  '.cm-placeholder': { color: 'var(--text-3)' },
});

/** A Cypher editor: syntax colours, line numbers, brackets, undo; Ctrl+Enter runs. */
@Component({
  selector: 'app-cypher-editor',
  template: '',
  styles: `
    :host {
      display: block;
      overflow: hidden;
    }
  `,
})
export class CypherEditor {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  readonly value = model('');
  readonly label = input('');
  readonly hint = input('');
  readonly run = output<void>();

  private view: EditorView | null = null;

  constructor() {
    afterNextRender(() => {
      this.view = new EditorView({
        parent: this.host,
        state: EditorState.create({
          doc: this.value(),
          extensions: [
            // Ahead of the default keys, where Ctrl+Enter inserts a line.
            Prec.highest(
              keymap.of([
                {
                  key: 'Mod-Enter',
                  run: () => {
                    this.run.emit();
                    return true;
                  },
                },
              ]),
            ),
            basicSetup,
            StreamLanguage.define(cypher),
            syntaxHighlighting(HIGHLIGHT),
            THEME,
            placeholder(this.hint()),
            EditorView.lineWrapping,
            EditorView.contentAttributes.of({ 'aria-label': this.label() }),
            EditorView.updateListener.of((update) => {
              if (update.docChanged) {
                this.value.set(update.state.doc.toString());
              }
            }),
          ],
        }),
      });
    });
    // A query set from outside (an example, a restored tab) replaces the text.
    effect(() => {
      const value = this.value();
      const view = this.view;
      if (view && view.state.doc.toString() !== value) {
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } });
      }
    });
    inject(DestroyRef).onDestroy(() => this.view?.destroy());
  }

  focus(): void {
    this.view?.focus();
  }
}

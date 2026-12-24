import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, input } from '@angular/core';
import { Router } from '@angular/router';
import { Marked, Token, TokenizerExtension } from 'marked';

import { Workspace } from '../../core/workspace';
import { EntityAvatar } from '../../shared/entity-avatar';
import { parseNodeId } from '../../shared/graph/graph-elements';
import { GraphNode } from './conversations';

/** How the assistant cites an entity: [[Label:id]]. Ids may contain colons. */
const CITATION = /\[\[([A-Za-z]+:[^\]|\n]+)\]\]/g;

/** Read by the lexer: [[Label:id]], or [[Label:id|name]] once the name is absorbed. */
const citation: TokenizerExtension = {
  name: 'citation',
  level: 'inline',
  start: (source) => source.indexOf('[['),
  tokenizer: (source) => {
    const match = /^\[\[([A-Za-z]+:[^\]|\n]+)(?:\|([^\]\n]+))?\]\]/.exec(source);
    return match ? { type: 'citation', raw: match[0], key: match[1], shown: match[2] } : undefined;
  },
};

const markdown = new Marked({ extensions: [citation] });

/** What the template renders: answers are drawn from their tokens, never inserted as HTML. */
type Inline =
  | { kind: 'text' | 'code'; text: string }
  | { kind: 'strong' | 'em' | 'del'; children: Inline[] }
  | { kind: 'link'; href: string; children: Inline[] }
  | { kind: 'break' }
  | { kind: 'entity'; label: string; id: string; name: string; shown: boolean }
  | { kind: 'source'; href: string; name: string; short: string };

type Block =
  | { kind: 'paragraph' | 'heading'; children: Inline[] }
  | { kind: 'list'; ordered: boolean; start: number; items: Block[][] }
  | { kind: 'quote'; children: Block[] }
  | { kind: 'code'; text: string }
  | { kind: 'rule' }
  | { kind: 'table'; header: Inline[][]; rows: Inline[][][] };

/** The entities an answer cites, as Label:id. */
export function citedKeys(answer: string): Set<string> {
  return new Set([...answer.matchAll(CITATION)].map((match) => match[1]));
}

/**
 * Rewrites "name [[Label:id]]" as "[[Label:id|name]]" when the words before a citation are
 * the entity's name, so that the chip shows the name instead of repeating it.
 */
export function absorbNames(text: string, entities: ReadonlyMap<string, GraphNode>): string {
  let result = '';
  let last = 0;
  for (const match of text.matchAll(CITATION)) {
    let before = text.slice(last, match.index);
    let cited = match[0];
    const name = entities.get(match[1])?.name;
    const trimmed = before.trimEnd();
    const start = trimmed.length - (name?.length ?? 0);
    const absorbed =
      !!name &&
      start >= 0 &&
      !/[[\]|]/.test(name) &&
      trimmed.slice(start).toLowerCase() === name.toLowerCase() &&
      // The name must start a word: "metformin" is not the end of "normetformin".
      !/[\p{L}\p{N}]$/u.test(trimmed.slice(0, start));
    if (absorbed) {
      cited = `[[${match[1]}|${trimmed.slice(start)}]]`;
      before = trimmed.slice(0, start);
    }
    result += before + cited;
    last = match.index + match[0].length;
  }
  return result + text.slice(last);
}

/** How the assistant cites a passage of the literature: [[Passage:PMID:123]]. */
const PASSAGE = 'Passage:';

/** Where a cited passage can be read: PubMed for an abstract, the Disease Ontology otherwise. */
export function passageUrl(id: string): string {
  return id.startsWith('PMID:')
    ? `https://pubmed.ncbi.nlm.nih.gov/${encodeURIComponent(id.slice(5))}/`
    : `https://disease-ontology.org/?id=${encodeURIComponent(id)}`;
}

function isWebLink(href: string): boolean {
  return /^https?:\/\//i.test(href);
}

/**
 * An answer of the assistant: Markdown with the entities it cites as chips that open their
 * page. A citation of an entity no tool call returned is left out, as the text names it.
 */
@Component({
  selector: 'app-answer-text',
  imports: [EntityAvatar, NgTemplateOutlet],
  templateUrl: './answer-text.html',
  styleUrl: './answer-text.scss',
})
export class AnswerText {
  private readonly workspace = inject(Workspace);
  private readonly router = inject(Router);

  readonly text = input.required<string>();
  /** Entities of the conversation by Label:id, from the tool results. */
  readonly entities = input.required<ReadonlyMap<string, GraphNode>>();
  /** While the answer streams, a citation still being written is not shown. */
  readonly streaming = input(false);

  protected readonly blocks = computed(() => {
    const text = this.streaming() ? this.text().replace(/\[\[[^\]]*\]?$/, '') : this.text();
    return this.toBlocks(markdown.lexer(absorbNames(text, this.entities())));
  });

  protected open(entity: { label: string; id: string }): void {
    const url = this.router.serializeUrl(
      this.router.createUrlTree(['/entities', entity.label, entity.id]),
    );
    this.workspace.open(url, { newTab: true });
  }

  private toBlocks(tokens: Token[] = []): Block[] {
    return tokens.flatMap((token): Block[] => {
      switch (token.type) {
        case 'paragraph':
        case 'heading':
          return [{ kind: token.type, children: this.toInline(token.tokens) }];
        case 'text':
          // The text of a tight list item.
          return [{ kind: 'paragraph', children: this.toInline(token.tokens ?? [token]) }];
        case 'list':
          return [
            {
              kind: 'list',
              ordered: token.ordered,
              start: Number(token.start) || 1,
              items: token.items.map((item: Token & { tokens: Token[] }) =>
                this.toBlocks(item.tokens),
              ),
            },
          ];
        case 'blockquote':
          return [{ kind: 'quote', children: this.toBlocks(token.tokens) }];
        case 'code':
          return [{ kind: 'code', text: token.text }];
        case 'hr':
          return [{ kind: 'rule' }];
        case 'table':
          return [
            {
              kind: 'table',
              header: token.header.map((cell: { tokens: Token[] }) => this.toInline(cell.tokens)),
              rows: token.rows.map((row: { tokens: Token[] }[]) =>
                row.map((cell) => this.toInline(cell.tokens)),
              ),
            },
          ];
        case 'space':
          return [];
        default:
          return [{ kind: 'paragraph', children: [{ kind: 'text', text: token.raw }] }];
      }
    });
  }

  private toInline(tokens: Token[] = []): Inline[] {
    return tokens.flatMap((token): Inline[] => {
      switch (token.type) {
        case 'text':
          return 'tokens' in token && token.tokens
            ? this.toInline(token.tokens)
            : [{ kind: 'text', text: token.text }];
        case 'escape':
          return [{ kind: 'text', text: token.text }];
        case 'codespan':
          return [{ kind: 'code', text: token.text }];
        case 'strong':
        case 'em':
        case 'del':
          return [{ kind: token.type, children: this.toInline(token.tokens) }];
        case 'link':
          return isWebLink(token.href)
            ? [{ kind: 'link', href: token.href, children: this.toInline(token.tokens) }]
            : this.toInline(token.tokens);
        case 'br':
          return [{ kind: 'break' }];
        case 'citation':
          return this.toEntity(token['key'], token['shown']);
        default:
          return [{ kind: 'text', text: token.raw }];
      }
    });
  }

  private toEntity(key: string, shown: string | undefined): Inline[] {
    const known = this.entities().get(key);
    if (known && key.startsWith(PASSAGE)) {
      const id = key.slice(PASSAGE.length);
      const short = id.startsWith('PMID:') ? `PMID ${id.slice(5)}` : 'DO';
      return [{ kind: 'source', href: passageUrl(id), name: known.name ?? '', short }];
    }
    const entity = parseNodeId(key);
    if (!entity || !known) {
      return [];
    }
    return [{ kind: 'entity', ...entity, name: shown ?? known.name ?? entity.id, shown: !!shown }];
  }
}

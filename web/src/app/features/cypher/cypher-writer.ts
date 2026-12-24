import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

/** A query written by the assistant service for a question, checked by the API, not run. */
export interface WrittenQuery {
  question: string;
  cypher: string;
  explanation: string;
  /** Neo4j's warnings left after the last attempt. */
  warnings: string[];
  /** Earlier queries the API refused or Neo4j warned about, before this one. */
  attempts: { cypher: string; problem: string }[];
}

/** Text-to-Cypher, served by the assistant service next to the conversations. */
@Injectable({ providedIn: 'root' })
export class CypherWriter {
  private readonly http = inject(HttpClient);

  /** The explanation comes in the language given, the one of the interface. */
  write(question: string, language: string): Observable<WrittenQuery> {
    return this.http.post<WrittenQuery>('/agent/cypher', { question, language });
  }
}

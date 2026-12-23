import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { GraphApi } from './graph-api';

describe('GraphApi', () => {
  let api: GraphApi;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    api = TestBed.inject(GraphApi);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('omits unset filters from the query string', () => {
    api.search('breast canc').subscribe();
    const request = http.expectOne((req) => req.url === '/api/search');
    expect(request.request.params.keys()).toEqual(['q', 'limit']);
    expect(request.request.params.get('q')).toBe('breast canc');
    request.flush([]);
  });

  it('encodes identifiers in the path', () => {
    api.entity('Disease', 'DOID:1612').subscribe();
    http.expectOne('/api/entities/Disease/DOID%3A1612').flush({});
  });

  it('sends neighbour filters and pagination', () => {
    api
      .neighbors('Gene', '1', { direction: 'out', rel_type: undefined, limit: 25, offset: 50 })
      .subscribe();
    const request = http.expectOne((req) => req.url === '/api/entities/Gene/1/neighbors');
    expect(request.request.params.toString()).toBe('direction=out&limit=25&offset=50');
    request.flush({ total: 0, limit: 25, offset: 50, items: [] });
  });

  it('sends both path endpoints and the hop limit', () => {
    api
      .paths({
        source: { label: 'Compound', id: 'DB00331' },
        target: { label: 'Disease', id: 'DOID:9352' },
        maxHops: 3,
      })
      .subscribe();
    const request = http.expectOne((req) => req.url === '/api/paths');
    expect(request.request.params.toString()).toBe(
      'source_label=Compound&source_id=DB00331&target_label=Disease&target_id=DOID:9352&max_hops=3',
    );
    request.flush([]);
  });

  it('scopes analytics to a label only when one is given', () => {
    api.degrees().subscribe();
    api.components('Gene').subscribe();
    api.communities().subscribe();
    const degrees = http.expectOne('/api/analytics/degrees');
    expect(degrees.request.params.keys()).toEqual([]);
    degrees.flush({});
    http.expectOne('/api/analytics/components?label=Gene').flush({});
    http.expectOne('/api/analytics/communities').flush({});
  });
});

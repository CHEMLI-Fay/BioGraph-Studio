"""Passages for retrieval: Disease Ontology definitions and PubMed review abstracts.

Each passage is a `Passage` node holding its text, its source and an embedding. Passages are
kept apart from the Hetionet relationships, so the degrees, rankings and analyses of the graph
do not change: the entities a passage mentions are listed in `mentions` as Label:id references.
An abstract is one passage. It is short enough to embed whole, and splitting it would cut a
finding from the population and method it applies to.
"""

import logging
import re
import time
import xml.etree.ElementTree as ElementTree
from collections.abc import Callable, Iterable, Iterator
from dataclasses import asdict, dataclass, field

import httpx2
from neo4j import Driver

logger = logging.getLogger(__name__)

DOID_URL = "http://purl.obolibrary.org/obo/doid.obo"
EUTILS_URL = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils"
# NCBI allows three requests a second without an API key, and asks tools to name themselves.
EUTILS_PAUSE = 0.4
EUTILS_TOOL = "biograph-studio"
FETCH_BATCH = 200
EMBED_BATCH = 50
# Labels whose names are looked for in passages. Gene symbols are matched as written.
MENTIONED_LABELS = ("Disease", "Compound", "Anatomy", "Symptom", "Gene")
DEFINITION = re.compile(r'^def: "((?:[^"\\]|\\.)*)"')
SYMBOL = re.compile(r"(?<![\w-])[A-Z][A-Z0-9]{2,}(?![\w-])")

SCHEMA = (
    "CREATE CONSTRAINT passage_id IF NOT EXISTS FOR (p:Passage) REQUIRE p.id IS UNIQUE",
    "CREATE FULLTEXT INDEX passage_text IF NOT EXISTS FOR (p:Passage) ON EACH [p.title, p.text]",
    "CREATE VECTOR INDEX passage_embedding IF NOT EXISTS FOR (p:Passage) ON p.embedding "
    "OPTIONS {{indexConfig: {{`vector.dimensions`: {dimensions}, "
    "`vector.similarity_function`: 'cosine'}}}}",
)
WRITE = (
    "UNWIND $rows AS row "
    "MERGE (p:Passage {id: row.id}) "
    "SET p += row.properties, p.embedding = row.embedding"
)


@dataclass
class Passage:
    id: str
    source: str
    title: str
    text: str
    url: str
    year: int | None = None
    journal: str | None = None
    mentions: list[str] = field(default_factory=list)

    @property
    def content(self) -> str:
        """What is embedded: the title, then the text."""
        return f"{self.title}\n{self.text}"


class MentionFinder:
    """Finds the entities a text names: diseases, compounds, anatomy and symptoms by name,
    ignoring case, and genes by their symbol written exactly, three characters or more."""

    def __init__(self, entities: Iterable[tuple[str, str, str]]):
        self._names: dict[str, set[str]] = {}
        self._symbols: dict[str, set[str]] = {}
        for label, entity_id, name in entities:
            reference = f"{label}:{entity_id}"
            if label == "Gene":
                if len(name) >= 3:
                    self._symbols.setdefault(name, set()).add(reference)
            elif len(name) >= 4:
                self._names.setdefault(name.lower(), set()).add(reference)
        # Longest names first, so "type 2 diabetes mellitus" wins over "diabetes mellitus".
        names = sorted(self._names, key=len, reverse=True)
        alternatives = "|".join(re.escape(name) for name in names) or r"(?!)"
        self._pattern = re.compile(rf"(?<![\w-])(?:{alternatives})(?![\w-])", re.IGNORECASE)

    def find(self, text: str) -> set[str]:
        found: set[str] = set()
        for match in self._pattern.finditer(text):
            found |= self._names[match.group(0).lower()]
        for symbol in SYMBOL.findall(text):
            found |= self._symbols.get(symbol, set())
        return found


def parse_definitions(obo: str, wanted: set[str]) -> dict[str, str]:
    """The definitions of the wanted terms of an OBO file, by term id."""
    definitions = {}
    for block in obo.split("\n[Term]\n")[1:]:
        term_id = definition = None
        for line in block.splitlines():
            if line.startswith("["):
                break  # the next stanza, such as [Typedef]
            if line.startswith("id: "):
                term_id = line[4:].strip()
            elif match := DEFINITION.match(line):
                definition = match.group(1).replace('\\"', '"')
        if term_id in wanted and definition:
            definitions[term_id] = definition
    return definitions


def parse_pubmed(xml: str) -> Iterator[Passage]:
    """Passages of the articles of a PubMed efetch response that have an abstract."""
    for article in ElementTree.fromstring(xml).iter("PubmedArticle"):
        pmid = article.findtext("MedlineCitation/PMID")
        title_element = article.find(".//ArticleTitle")
        title = "".join(title_element.itertext()).strip() if title_element is not None else ""
        sections = []
        for section in article.iterfind(".//Abstract/AbstractText"):
            text = "".join(section.itertext()).strip()
            heading = section.get("Label")
            sections.append(f"{heading.capitalize()}: {text}" if heading else text)
        if not pmid or not title or not sections:
            continue
        date = article.find(".//JournalIssue/PubDate")
        year = None
        if date is not None:
            written = date.findtext("Year") or (date.findtext("MedlineDate") or "")[:4]
            year = int(written) if written.isdigit() else None
        yield Passage(
            id=f"PMID:{pmid}",
            source="PubMed",
            title=title,
            text=" ".join(sections),
            url=f"https://pubmed.ncbi.nlm.nih.gov/{pmid}/",
            year=year,
            journal=article.findtext(".//Journal/Title"),
        )


def read_entities(driver: Driver, database: str) -> list[tuple[str, str, str]]:
    entities = []
    for label in MENTIONED_LABELS:
        records, _, _ = driver.execute_query(
            f"MATCH (n:{label}) RETURN toString(n.id) AS id, n.name AS name", database_=database
        )
        entities += [(label, record["id"], record["name"]) for record in records if record["name"]]
    return entities


def collect_passages(
    client: httpx2.Client,
    diseases: list[tuple[str, str]],
    finder: MentionFinder,
    reviews_per_disease: int,
    pause: Callable[[], None] = lambda: time.sleep(EUTILS_PAUSE),
) -> list[Passage]:
    """Definitions of the diseases, then the most relevant PubMed reviews about each."""
    passages: dict[str, Passage] = {}
    response = client.get(DOID_URL, follow_redirects=True)
    response.raise_for_status()
    definitions = parse_definitions(response.text, {disease_id for disease_id, _ in diseases})
    for disease_id, name in diseases:
        if definition := definitions.get(disease_id):
            passages[disease_id] = Passage(
                id=disease_id,
                source="Disease Ontology",
                title=name,
                text=definition,
                url=f"https://disease-ontology.org/?id={disease_id}",
                mentions=sorted({f"Disease:{disease_id}"} | finder.find(definition)),
            )
    logger.info("Found definitions for %d of %d diseases", len(passages), len(diseases))

    subjects: dict[str, set[str]] = {}
    for disease_id, name in diseases:
        response = client.get(
            f"{EUTILS_URL}/esearch.fcgi",
            params={
                "db": "pubmed",
                "term": f'"{name}"[Title/Abstract] AND review[Publication Type] AND hasabstract',
                "retmax": reviews_per_disease,
                "sort": "relevance",
                "retmode": "json",
                "tool": EUTILS_TOOL,
            },
        )
        response.raise_for_status()
        for pmid in response.json()["esearchresult"]["idlist"]:
            subjects.setdefault(pmid, set()).add(f"Disease:{disease_id}")
        pause()
    pmids = sorted(subjects)
    for start in range(0, len(pmids), FETCH_BATCH):
        response = client.post(
            f"{EUTILS_URL}/efetch.fcgi",
            data={
                "db": "pubmed",
                "id": ",".join(pmids[start : start + FETCH_BATCH]),
                "retmode": "xml",
                "tool": EUTILS_TOOL,
            },
        )
        response.raise_for_status()
        for passage in parse_pubmed(response.text):
            pmid = passage.id.removeprefix("PMID:")
            passage.mentions = sorted(subjects[pmid] | finder.find(passage.content))
            passages[passage.id] = passage
        pause()
    logger.info("Collected %d PubMed abstracts", len(passages) - len(definitions))
    return list(passages.values())


def patient(
    embed: Callable[[list[str]], list[list[float]]], attempts: int = 4, wait: float = 65.0
) -> Callable[[list[str]], list[list[float]]]:
    """Retries a rate-limited batch after a minute: free tiers limit requests per minute."""

    def call(texts: list[str]) -> list[list[float]]:
        for attempt in range(1, attempts + 1):
            try:
                return embed(texts)
            except Exception as error:
                limited = "429" in str(error) or "RESOURCE_EXHAUSTED" in str(error)
                if not limited or attempt == attempts:
                    raise
                logger.warning("Rate limited; retrying in %.0fs", wait)
                time.sleep(wait)
        raise AssertionError("unreachable")

    return call


def apply_schema(driver: Driver, database: str, dimensions: int) -> None:
    for statement in SCHEMA:
        driver.execute_query(statement.format(dimensions=int(dimensions)), database_=database)


def stored_ids(driver: Driver, database: str) -> set[str]:
    records, _, _ = driver.execute_query(
        "MATCH (p:Passage) WHERE p.embedding IS NOT NULL RETURN p.id AS id", database_=database
    )
    return {record["id"] for record in records}


def store(
    driver: Driver,
    database: str,
    passages: list[Passage],
    embed: Callable[[list[str]], list[list[float]]],
    batch_size: int = EMBED_BATCH,
) -> int:
    """Embed the passages batch by batch and write each batch, so an interrupted run
    (a spent quota) resumes where it stopped."""
    for start in range(0, len(passages), batch_size):
        batch = passages[start : start + batch_size]
        vectors = embed([passage.content for passage in batch])
        rows = [
            {"id": passage.id, "properties": asdict(passage), "embedding": vector}
            for passage, vector in zip(batch, vectors, strict=True)
        ]
        driver.execute_query(WRITE, rows=rows, database_=database)
        logger.info("Stored %d of %d passages", start + len(batch), len(passages))
    return len(passages)

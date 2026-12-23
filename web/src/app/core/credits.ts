/** Where the data and the pictures come from, with their licences, shown in Settings > About. */

export interface DataSource {
  name: string;
  licence: string;
}

/**
 * The resources Hetionet integrated for each label, as recorded in the `sources` and
 * `license` properties of the nodes.
 */
export const DATA_SOURCES: Record<string, DataSource[]> = {
  Gene: [{ name: 'Entrez Gene', licence: 'CC0 1.0' }],
  Compound: [{ name: 'DrugBank', licence: 'CC BY-NC 4.0' }],
  Disease: [{ name: 'Disease Ontology', licence: 'CC BY 3.0' }],
  Anatomy: [{ name: 'Uberon', licence: 'CC BY 3.0' }],
  SideEffect: [{ name: 'UMLS via SIDER 4.1', licence: 'CC BY-NC-SA 4.0' }],
  Symptom: [{ name: 'MeSH', licence: 'CC0 1.0' }],
  BiologicalProcess: [{ name: 'Gene Ontology', licence: 'CC BY 4.0' }],
  CellularComponent: [{ name: 'Gene Ontology', licence: 'CC BY 4.0' }],
  MolecularFunction: [{ name: 'Gene Ontology', licence: 'CC BY 4.0' }],
  Pathway: [
    { name: 'Reactome via Pathway Commons', licence: 'CC BY 4.0' },
    { name: 'WikiPathways', licence: 'CC BY 3.0' },
  ],
  PharmacologicClass: [{ name: 'FDA via DrugCentral', licence: 'CC BY 4.0' }],
};

/** Authors and licences of the photographs in public/images. */
export interface ImageCredit {
  /** Where the application uses the image. */
  usage: string;
  file: string;
  title: string;
  author: string;
  licence: string;
  licenceUrl: string;
  source: string;
}

const CC_BY_2 = 'https://creativecommons.org/licenses/by/2.0/';

export const IMAGE_CREDITS: ImageCredit[] = [
  {
    usage: 'Gene',
    file: 'types/gene.webp',
    title: 'DNA model',
    author: 'Caroline Davis2010',
    licence: 'CC BY 2.0',
    licenceUrl: CC_BY_2,
    source: 'https://www.flickr.com/photos/53416677@N08/4973532326',
  },
  {
    usage: 'Compound',
    file: 'types/compound.webp',
    title: 'Pills 1',
    author: 'e-MagineArt.com',
    licence: 'CC BY 2.0',
    licenceUrl: CC_BY_2,
    source: 'https://www.flickr.com/photos/50382026@N06/4741451457',
  },
  {
    usage: 'Disease',
    file: 'types/disease.webp',
    title: 'Breast Cancer Cells',
    author: 'National Institutes of Health',
    licence: 'Public domain',
    licenceUrl: 'https://creativecommons.org/publicdomain/mark/1.0/',
    source: 'https://www.flickr.com/photos/132318516@N08/26289119085',
  },
  {
    usage: 'Anatomy',
    file: 'types/anatomy.webp',
    title: 'Dissection of the thorax and abdomen',
    author: 'Thomas Fisher Rare Book Library, University of Toronto',
    licence: 'CC BY 2.0',
    licenceUrl: CC_BY_2,
    source: 'https://www.flickr.com/photos/34861056@N05/12288505633',
  },
  {
    usage: 'Side effect',
    file: 'types/side-effect.webp',
    title: 'Magic Pills',
    author: 'Jonathan Silverberg',
    licence: 'CC BY 2.0',
    licenceUrl: CC_BY_2,
    source: 'https://www.flickr.com/photos/53011234@N00/9194590737',
  },
  {
    usage: 'Symptom',
    file: 'types/symptom.webp',
    title: 'Clinical thermometer 38.7',
    author: 'Menchi',
    licence: 'CC BY-SA 3.0',
    licenceUrl: 'https://creativecommons.org/licenses/by-sa/3.0/',
    source: 'https://commons.wikimedia.org/wiki/File:Clinical_thermometer_38.7.JPG',
  },
  {
    usage: 'Biological process',
    file: 'types/biological-process.webp',
    title: 'Tripolar Mitosis',
    author: 'Ed Uthman',
    licence: 'CC BY 2.0',
    licenceUrl: CC_BY_2,
    source: 'https://www.flickr.com/photos/78147607@N00/481523351',
  },
  {
    usage: 'Cellular component',
    file: 'types/cellular-component.webp',
    title: 'Mitochondria',
    author: 'NICHD, National Institutes of Health',
    licence: 'CC BY 2.0',
    licenceUrl: CC_BY_2,
    source: 'https://www.flickr.com/photos/131057828@N07/17104540588',
  },
  {
    usage: 'Molecular function',
    file: 'types/molecular-function.webp',
    title: 'CYP4F2 protein structure',
    author: 'Maxim Masiutin',
    licence: 'CC0 1.0',
    licenceUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
    source: 'https://commons.wikimedia.org/w/index.php?curid=140994157',
  },
  {
    usage: 'Pathway',
    file: 'types/pathway.webp',
    title: 'Insulin like peptide 7 (Ilp7) neurons in the ventral nerve cord',
    author: 'gerit.linneweber',
    licence: 'CC BY 2.0',
    licenceUrl: CC_BY_2,
    source: 'https://www.flickr.com/photos/123883883@N03/14729847553',
  },
  {
    usage: 'Pharmacologic class',
    file: 'types/pharmacologic-class.webp',
    title: 'Pills (white rabbit)',
    author: 'erix!',
    licence: 'CC BY 2.0',
    licenceUrl: CC_BY_2,
    source: 'https://www.flickr.com/photos/68387408@N00/142789779',
  },
  {
    usage: 'Entities of another type',
    file: 'scenes/cells.webp',
    title: 'BPAE cells',
    author: 'CodonAUG',
    licence: 'CC BY 2.0',
    licenceUrl: CC_BY_2,
    source: 'https://www.flickr.com/photos/63450246@N03/6126222546',
  },
  {
    usage: 'Start page',
    file: 'scenes/immersive.webp',
    title: 'CAVE protein structure',
    author: 'Idaho National Laboratory',
    licence: 'CC BY 2.0',
    licenceUrl: CC_BY_2,
    source: 'https://www.flickr.com/photos/30369883@N03/5168203850',
  },
  {
    usage: 'Start page',
    file: 'scenes/cancer-cell.webp',
    title: 'Bone cancer cell',
    author: 'National Institutes of Health',
    licence: 'Public domain',
    licenceUrl: 'https://creativecommons.org/publicdomain/mark/1.0/',
    source: 'https://www.flickr.com/photos/132318516@N08/20683459225',
  },
];

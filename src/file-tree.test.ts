import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyFileKind,
  filterFileTree,
  isLatexArtifactFile,
  partitionDirectoryEntries,
  splitFileNameForDisplay,
  type FileTreeEntry,
} from './file-tree.ts';

test('isLatexArtifactFile identifies LaTeX build artifacts and backup files without hiding core files', () => {
  const artifacts = [
    'Main_Document.aux',
    'Main_Document.bbl',
    'Main_Document.blg',
    'Main_Document.fdb_latexmk',
    'Main_Document.fls',
    'Main_Document.log',
    'Main_Document.out',
    'Main_Document.synctex.gz',
    'Main_Document.synctex.gz.sum.synctex',
    'Main_Document.synctex(busy)',
    'Main_Document.toc',
    'Main_Document.lof',
    'Main_Document.lot',
    'Main_Document.nav',
    'Main_Document.snm',
    'Main_Document.vrb',
    'Main_Document.tex.bak_pre_rescale',
    'Main_Document.tex.bak',
    'draft.bak2',
    'paper.run.xml',
  ];
  for (const name of artifacts) {
    assert.equal(isLatexArtifactFile(name), true, `expected artifact: ${name}`);
  }

  const primaryFiles = [
    'Main_Document.tex',
    'Main_Document.pdf',
    'Refs.bib',
    'IEEEtran.cls',
    'custom.sty',
    'fig1.pdf',
    'fig2.eps',
    'fig2.fig',
    'simulate_mimo.m',
    'README.md',
    'backup_notes.md',
    'baking.tex',
  ];
  for (const name of primaryFiles) {
    assert.equal(isLatexArtifactFile(name), false, `expected primary: ${name}`);
  }
});

test('classifyFileKind maps scientific file types to expected visual categories', () => {
  assert.equal(classifyFileKind('Main_Document.tex'), 'tex');
  assert.equal(classifyFileKind('IEEEtran.cls'), 'tex');
  assert.equal(classifyFileKind('Refs.bib'), 'bib');
  assert.equal(classifyFileKind('Main_Document.pdf'), 'pdf');
  assert.equal(classifyFileKind('fig2.fig'), 'figure');
  assert.equal(classifyFileKind('fig2.eps'), 'figure');
  assert.equal(classifyFileKind('plot_results.m'), 'script');
  assert.equal(classifyFileKind('Ide.tsx'), 'code');
  assert.equal(classifyFileKind('diagram.png'), 'image');
  assert.equal(classifyFileKind('README.md'), 'doc');
  assert.equal(classifyFileKind('Main_Document.aux'), 'artifact');
  assert.equal(classifyFileKind('LICENSE'), 'default');
});

test('splitFileNameForDisplay splits stem and extension while preserving compound and backup suffixes', () => {
  assert.deepEqual(splitFileNameForDisplay('Main_Document.tex'), {
    stem: 'Main_Document',
    ext: '.tex',
  });
  assert.deepEqual(splitFileNameForDisplay('Main_Document.synctex.gz'), {
    stem: 'Main_Document',
    ext: '.synctex.gz',
  });
  assert.deepEqual(splitFileNameForDisplay('Main_Document.synctex.gz.sum.synctex'), {
    stem: 'Main_Document.synctex.gz',
    ext: '.sum.synctex',
  });
  assert.deepEqual(splitFileNameForDisplay('Main_Document.tex.bak_pre_rescale'), {
    stem: 'Main_Document.tex',
    ext: '.bak_pre_rescale',
  });
  assert.deepEqual(splitFileNameForDisplay('figures', true), {
    stem: 'figures',
    ext: '',
  });
  assert.deepEqual(splitFileNameForDisplay('Makefile'), {
    stem: 'Makefile',
    ext: '',
  });
  assert.deepEqual(splitFileNameForDisplay('.gitignore'), {
    stem: '.gitignore',
    ext: '',
  });
});

test('partitionDirectoryEntries keeps directories and core paper files on top and groups artifacts separately', () => {
  const entries: FileTreeEntry[] = [
    {name: 'figures', path: 'figures', directory: true, blocked: false},
    {name: 'IEEEtran.cls', path: 'IEEEtran.cls', directory: false, blocked: false},
    {name: 'Main_Document.aux', path: 'Main_Document.aux', directory: false, blocked: false},
    {name: 'Main_Document.pdf', path: 'Main_Document.pdf', directory: false, blocked: false},
    {name: 'Main_Document.synctex.gz', path: 'Main_Document.synctex.gz', directory: false, blocked: false},
    {name: 'Main_Document.tex', path: 'Main_Document.tex', directory: false, blocked: false},
    {name: 'Main_Document.tex.bak_pre_rescale', path: 'Main_Document.tex.bak_pre_rescale', directory: false, blocked: false},
    {name: 'Refs.bib', path: 'Refs.bib', directory: false, blocked: false},
  ];

  const {primary, artifacts} = partitionDirectoryEntries(entries);
  assert.deepEqual(
    primary.map((e) => e.name),
    ['figures', 'IEEEtran.cls', 'Main_Document.pdf', 'Main_Document.tex', 'Refs.bib'],
  );
  assert.deepEqual(
    artifacts.map((e) => e.name),
    ['Main_Document.aux', 'Main_Document.synctex.gz', 'Main_Document.tex.bak_pre_rescale'],
  );
});

test('filterFileTree auto-expands matching directories and surfaces matching LaTeX artifacts', () => {
  const trees: Record<string, FileTreeEntry[]> = {
    '': [
      {name: 'figures', path: 'figures', directory: true, blocked: false},
      {name: 'scripts', path: 'scripts', directory: true, blocked: false},
      {name: 'Main_Document.aux', path: 'Main_Document.aux', directory: false, blocked: false},
      {name: 'Main_Document.synctex.gz', path: 'Main_Document.synctex.gz', directory: false, blocked: false},
      {name: 'Main_Document.tex', path: 'Main_Document.tex', directory: false, blocked: false},
      {name: 'Main_Document.tex.bak_pre_rescale', path: 'Main_Document.tex.bak_pre_rescale', directory: false, blocked: false},
      {name: 'Refs.bib', path: 'Refs.bib', directory: false, blocked: false},
    ],
    figures: [
      {name: 'fig1.pdf', path: 'figures/fig1.pdf', directory: false, blocked: false},
      {name: 'fig2.eps', path: 'figures/fig2.eps', directory: false, blocked: false},
    ],
    scripts: [
      {name: 'run_sim.m', path: 'scripts/run_sim.m', directory: false, blocked: false},
    ],
  };

  // Search for nested figure extension
  const epsResult = filterFileTree(trees, 'eps');
  assert.equal(epsResult.active, true);
  assert.equal(epsResult.matchCount, 1);
  assert.deepEqual(
    epsResult.entriesByDir[''].map((e) => e.name),
    ['figures'],
  );
  assert.deepEqual(
    epsResult.entriesByDir['figures'].map((e) => e.name),
    ['fig2.eps'],
  );
  assert.equal(epsResult.autoExpandedDirs.has('figures'), true);
  assert.equal(epsResult.autoExpandedArtifactDirs.size, 0);

  // Search for "tex" surfaces both Main_Document.tex and matching build artifacts
  const texResult = filterFileTree(trees, 'tex');
  assert.equal(texResult.active, true);
  assert.deepEqual(
    texResult.entriesByDir[''].map((e) => e.name),
    ['Main_Document.synctex.gz', 'Main_Document.tex', 'Main_Document.tex.bak_pre_rescale'],
  );
  assert.equal(texResult.autoExpandedArtifactDirs.has(''), true);

  // Search for "aux" surfaces collapsed artifact group automatically
  const auxResult = filterFileTree(trees, 'AUX');
  assert.equal(auxResult.matchCount, 1);
  assert.deepEqual(
    auxResult.entriesByDir[''].map((e) => e.name),
    ['Main_Document.aux'],
  );
  assert.equal(auxResult.autoExpandedArtifactDirs.has(''), true);

  // Empty query returns inactive unfiltered state
  const emptyResult = filterFileTree(trees, '   ');
  assert.equal(emptyResult.active, false);
  assert.equal(emptyResult.entriesByDir, trees);
});

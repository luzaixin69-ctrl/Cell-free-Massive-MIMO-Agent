import {test} from 'node:test';
import assert from 'node:assert/strict';
import {isSafeUrl, parseInline, parseMarkdown} from './markdown.ts';
import {shouldSubmitOnEnter} from './composer-keys.ts';

test('parseMarkdown renders fenced code blocks including aligned directory trees', () => {
  const md = [
    '当前项目目录结构如下：',
    '',
    '```text',
    'project/',
    '├── Main_Document.tex',
    '├── figures/',
    '│   └── fig1_se.pdf',
    '└── src/',
    '    └── sim.m',
    '```',
  ].join('\n');

  const blocks = parseMarkdown(md);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].type, 'paragraph');
  assert.equal(blocks[1].type, 'code');
  if (blocks[1].type === 'code') {
    assert.equal(blocks[1].lang, 'text');
    assert.equal(blocks[1].closed, true);
    assert.equal(
      blocks[1].content,
      [
        'project/',
        '├── Main_Document.tex',
        '├── figures/',
        '│   └── fig1_se.pdf',
        '└── src/',
        '    └── sim.m',
      ].join('\n'),
    );
  }
});

test('parseMarkdown supports streaming unclosed fenced code blocks safely', () => {
  const partial1 = '正在输出代码：\n```matlab\nN = 64;\nH = randn(N, K);';
  const blocks1 = parseMarkdown(partial1);
  assert.equal(blocks1.length, 2);
  assert.equal(blocks1[1].type, 'code');
  if (blocks1[1].type === 'code') {
    assert.equal(blocks1[1].lang, 'matlab');
    assert.equal(blocks1[1].closed, false);
    assert.equal(blocks1[1].content, 'N = 64;\nH = randn(N, K);');
  }

  const partialJustOpened = '```python';
  const blocks2 = parseMarkdown(partialJustOpened);
  assert.equal(blocks2.length, 1);
  assert.equal(blocks2[0].type, 'code');
  if (blocks2[0].type === 'code') {
    assert.equal(blocks2[0].lang, 'python');
    assert.equal(blocks2[0].closed, false);
    assert.equal(blocks2[0].content, '');
  }
});

test('parseMarkdown handles headings, lists (including nested), quotes, and tables', () => {
  const md = [
    '## 仿真参数核对',
    '',
    '- 接入点数量 `M = 40`',
    '  - 分布方式：**随机均匀分布**',
    '- 用户数量 `K = 10`',
    '',
    '1. 先运行 `init_channel.m`',
    '2. 再运行 `main_sim.m`',
    '',
    '> 注意：保持与论文 Table I 一致。',
    '',
    '| 参数 | 符号 | 取值 |',
    '| :--- | :---: | ---: |',
    '| 载波频率 | `f_c` | 3.5 GHz |',
    '| 管道测试 | `a | b` | 10 \\| 20 |',
  ].join('\n');

  const blocks = parseMarkdown(md);
  assert.equal(blocks.map((b) => b.type).join(','), 'heading,list,list,blockquote,table');

  const heading = blocks[0];
  assert.equal(heading.type, 'heading');
  if (heading.type === 'heading') {
    assert.equal(heading.level, 2);
  }

  const ul = blocks[1];
  assert.equal(ul.type, 'list');
  if (ul.type === 'list') {
    assert.equal(ul.ordered, false);
    assert.equal(ul.items.length, 2);
    assert.equal(ul.items[0].children.length, 1);
    assert.equal(ul.items[0].children[0].type, 'list');
  }

  const ol = blocks[2];
  assert.equal(ol.type, 'list');
  if (ol.type === 'list') {
    assert.equal(ol.ordered, true);
    assert.equal(ol.start, 1);
    assert.equal(ol.items.length, 2);
  }

  const table = blocks[4];
  assert.equal(table.type, 'table');
  if (table.type === 'table') {
    assert.deepEqual(table.alignments, ['left', 'center', 'right']);
    assert.equal(table.headers.length, 3);
    assert.equal(table.rows.length, 2);
    assert.deepEqual(table.rows[1][1], [{type: 'code', value: 'a | b'}]);
    assert.deepEqual(table.rows[1][2], [{type: 'text', value: '10 | 20'}]);
  }
});

test('parseInline protects scientific identifiers and blocks XSS / unsafe URLs', () => {
  // Scientific snake_case identifiers must not be mangled into emphasis
  const sci = parseInline('信道变量 h_mk_est 与 snr_db_max 在 **核心公式** 中使用 `P_max`');
  assert.ok(sci.some((n) => n.type === 'text' && n.value.includes('h_mk_est 与 snr_db_max')));
  assert.ok(sci.some((n) => n.type === 'strong'));
  assert.ok(sci.some((n) => n.type === 'code' && n.value === 'P_max'));

  // Raw HTML stays literal text (React escapes text nodes; zero dangerouslySetInnerHTML)
  const xssText = '<script>alert(1)</script> <img src=x onerror=alert(2)>';
  const xssNodes = parseInline(xssText);
  assert.deepEqual(xssNodes, [{type: 'text', value: xssText}]);

  // Unsafe URL schemes are rejected while https/mailto remain allowed
  assert.equal(isSafeUrl('https://ieeexplore.ieee.org/document/123'), true);
  assert.equal(isSafeUrl('mailto:author@example.com'), true);
  assert.equal(isSafeUrl('javascript:alert(1)'), false);
  assert.equal(isSafeUrl('  JaVaScRiPt:alert(1)'), false);
  assert.equal(isSafeUrl('data:text/html,<script>alert(1)</script>'), false);

  const linkMix = parseInline(
    '[安全链接](https://example.com/a(1)) 和 [恶意链接](javascript:alert(1))',
  );
  assert.ok(
    linkMix.some(
      (n) => n.type === 'link' && n.href === 'https://example.com/a(1)' && n.text === '安全链接',
    ),
  );
  assert.ok(!linkMix.some((n) => n.type === 'link' && n.href.toLowerCase().includes('javascript')));

  // Unclosed inline backtick during streaming stays plain text
  const unclosedInline = parseInline('正在输入 `snr_db');
  assert.deepEqual(unclosedInline, [{type: 'text', value: '正在输入 `snr_db'}]);
});

test('shouldSubmitOnEnter handles Enter, Shift+Enter, modifiers, and Chinese IME safely', () => {
  const base = {
    key: 'Enter',
    shiftKey: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    isComposing: false,
    keyCode: 13,
    composing: false,
  };

  assert.equal(shouldSubmitOnEnter(base), true);
  assert.equal(shouldSubmitOnEnter({...base, shiftKey: true}), false);
  assert.equal(shouldSubmitOnEnter({...base, ctrlKey: true}), false);
  assert.equal(shouldSubmitOnEnter({...base, altKey: true}), false);
  assert.equal(shouldSubmitOnEnter({...base, metaKey: true}), false);

  // Chinese IME composition guards
  assert.equal(shouldSubmitOnEnter({...base, isComposing: true}), false);
  assert.equal(shouldSubmitOnEnter({...base, composing: true}), false);
  assert.equal(shouldSubmitOnEnter({...base, keyCode: 229}), false);
  assert.equal(shouldSubmitOnEnter({...base, key: 'Process'}), false);

  // Non-Enter keys
  assert.equal(shouldSubmitOnEnter({...base, key: 'a', keyCode: 65}), false);
});

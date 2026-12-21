/**
 * IMS QTI 2.1 assessment package import/export.
 *
 * The package is the standard trio: an `imsmanifest.xml`, an assessment test
 * XML, and one item XML per question. Exported items preserve prompts,
 * choices, correct responses, marks, rubric metadata, stimulus prose and the
 * deterministic SVG diagram (with its PCG64 seed as a data attribute).
 *
 * Node has no DOMParser, so this module carries a small, strict XML parser:
 * prolog/comments/CDATA/entities/self-closing tags are handled, and malformed
 * markup throws instead of silently losing content.
 */

export type QtiQuestionType = 'multiple_choice' | 'extended_text' | 'short_answer' | 'numeric' | 'true_false';

export interface QtiRubricRow {
  criterion: string;
  maxMarks: number;
  descriptor?: string;
}

export interface QtiItem {
  id: string;
  title: string;
  prompt: string;
  questionType: QtiQuestionType;
  marks: number;
  options: string[];
  correctOptionIndex?: number;
  correctAnswer?: string;
  stimulus?: { title: string; text: string };
  diagramSvg?: string;
  diagramSeed?: string;
  rubric: QtiRubricRow[];
  metadata: Record<string, string>;
}

export interface QtiAssessment {
  id: string;
  title: string;
  items: QtiItem[];
  metadata: Record<string, string>;
}

export interface QtiPackage {
  manifest: string;
  test: string;
  items: Record<string, string>;
}

/* --------------------------------- XML core --------------------------------- */

export interface XmlNode {
  name: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

function decodeEntities(text: string): string {
  return String(text || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, value) => String.fromCodePoint(parseInt(value, 16)))
    .replace(/&#(\d+);/g, (_, value) => String.fromCodePoint(Number(value)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

export function escapeXml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Minimal well-formed XML parser with a single root element. */
export function parseXml(source: string): XmlNode {
  const text = String(source || '');
  const root: XmlNode = { name: '#document', attrs: {}, children: [], text: '' };
  const stack: XmlNode[] = [root];
  let index = 0;
  while (index < text.length) {
    const open = text.indexOf('<', index);
    if (open < 0) {
      stack[stack.length - 1].text += decodeEntities(text.slice(index));
      break;
    }
    if (open > index) stack[stack.length - 1].text += decodeEntities(text.slice(index, open));
    if (text.startsWith('<!--', open)) {
      const close = text.indexOf('-->', open + 4);
      if (close < 0) throw new Error('Unterminated XML comment.');
      index = close + 3;
      continue;
    }
    if (text.startsWith('<![CDATA[', open)) {
      const close = text.indexOf(']]>', open + 9);
      if (close < 0) throw new Error('Unterminated CDATA section.');
      stack[stack.length - 1].text += text.slice(open + 9, close);
      index = close + 3;
      continue;
    }
    if (text.startsWith('<?', open)) {
      const close = text.indexOf('?>', open + 2);
      if (close < 0) throw new Error('Unterminated XML processing instruction.');
      index = close + 2;
      continue;
    }
    if (text.startsWith('<!', open)) {
      const close = text.indexOf('>', open + 2);
      if (close < 0) throw new Error('Unterminated XML declaration.');
      index = close + 1;
      continue;
    }
    const close = text.indexOf('>', open + 1);
    if (close < 0) throw new Error('Unterminated XML tag.');
    const raw = text.slice(open + 1, close).trim();
    if (raw.startsWith('/')) {
      const name = raw.slice(1).trim();
      const node = stack.pop();
      if (!node || node.name !== name) throw new Error(`Mismatched XML close tag </${name}>.`);
      if (!stack.length) throw new Error('XML has content after its root element.');
      index = close + 1;
      continue;
    }
    const selfClosing = raw.endsWith('/');
    const body = selfClosing ? raw.slice(0, -1).trim() : raw;
    const nameMatch = body.match(/^([^\s]+)/);
    if (!nameMatch) throw new Error('XML tag is missing a name.');
    const name = nameMatch[1];
    const attrs: Record<string, string> = {};
    const attrSource = body.slice(name.length);
    const attrPattern = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
    let match: RegExpExecArray | null;
    while ((match = attrPattern.exec(attrSource))) {
      attrs[match[1]] = decodeEntities(match[3] ?? match[4] ?? '');
    }
    const node: XmlNode = { name, attrs, children: [], text: '' };
    stack[stack.length - 1].children.push(node);
    if (!selfClosing) stack.push(node);
    index = close + 1;
  }
  if (stack.length !== 1) throw new Error(`Unclosed XML element <${stack[stack.length - 1].name}>.`);
  const roots = root.children;
  if (roots.length !== 1) throw new Error('An XML document needs exactly one root element.');
  return roots[0];
}

export function findAll(node: XmlNode | null | undefined, name: string): XmlNode[] {
  if (!node) return [];
  const out: XmlNode[] = [];
  for (const child of node.children) {
    if (child.name === name) out.push(child);
    out.push(...findAll(child, name));
  }
  return out;
}

export function findFirst(node: XmlNode | null | undefined, name: string): XmlNode | null {
  return findAll(node, name)[0] || null;
}

function attr(node: XmlNode | null | undefined, name: string, fallback = ''): string {
  return node?.attrs?.[name] ?? fallback;
}

function textOf(node: XmlNode | null | undefined): string {
  if (!node) return '';
  return `${node.text}${node.children.map(textOf).join('')}`.trim();
}

/* ------------------------------- QTI export ------------------------------- */

const QTI_NAMESPACES =
  'xmlns="http://www.imsglobal.org/xsd/imsqti_v2p1" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"';

function rubricXml(item: QtiItem): string {
  if (!item.rubric.length) return '';
  const rows = item.rubric
    .map((row) => `<tr><td>${escapeXml(row.criterion)}</td><td>${row.maxMarks}</td><td>${escapeXml(row.descriptor || '')}</td></tr>`)
    .join('');
  return `<rubricBlock view="scorer"><div class="papertrail-rubric"><table><tbody>${rows}</tbody></table></div></rubricBlock>`;
}

function bodyXml(item: QtiItem): string {
  const stimulus = item.stimulus
    ? `<div class="papertrail-stimulus" data-title="${escapeXml(item.stimulus.title)}">${escapeXml(item.stimulus.text)}</div>`
    : '';
  const diagram = item.diagramSvg
    ? `<div class="papertrail-diagram" data-pcg64-seed="${escapeXml(item.diagramSeed || '')}">${item.diagramSvg}</div>`
    : '';
  const prompt = `<p>${escapeXml(item.prompt)}</p>`;
  if (item.questionType === 'multiple_choice' || item.questionType === 'true_false') {
    const choices = item.options
      .map((option, index) => `<simpleChoice identifier="choice_${index}">${escapeXml(option)}</simpleChoice>`)
      .join('');
    return `<itemBody>${stimulus}${diagram}${prompt}<choiceInteraction responseIdentifier="RESPONSE" maxChoices="1" shuffle="false">${choices}</choiceInteraction></itemBody>`;
  }
  if (item.questionType === 'extended_text') {
    return `<itemBody>${stimulus}${diagram}${prompt}<extendedTextInteraction responseIdentifier="RESPONSE" expectedLength="400" /></itemBody>`;
  }
  return `<itemBody>${stimulus}${diagram}${prompt}<textEntryInteraction responseIdentifier="RESPONSE" expectedLength="40" /></itemBody>`;
}

function responseDeclaration(item: QtiItem): string {
  if (item.correctOptionIndex !== undefined) {
    return `<responseDeclaration identifier="RESPONSE" cardinality="single" baseType="identifier"><correctResponse><value>choice_${item.correctOptionIndex}</value></correctResponse></responseDeclaration>`;
  }
  if (item.correctAnswer !== undefined) {
    const baseType = item.questionType === 'numeric' ? 'float' : 'string';
    return `<responseDeclaration identifier="RESPONSE" cardinality="single" baseType="${baseType}"><correctResponse><value>${escapeXml(item.correctAnswer)}</value></correctResponse></responseDeclaration>`;
  }
  return `<responseDeclaration identifier="RESPONSE" cardinality="single" baseType="string" />`;
}

export function exportQtiItem(item: QtiItem): string {
  const metadata = Object.entries(item.metadata)
    .map(([key, value]) => `<papertrail:meta key="${escapeXml(key)}">${escapeXml(value)}</papertrail:meta>`)
    .join('');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<assessmentItem ${QTI_NAMESPACES} xmlns:papertrail="https://papertrail.app/qti" identifier="${escapeXml(item.id)}" title="${escapeXml(item.title)}" adaptive="false" timeDependent="false">`,
    `<outcomeDeclaration identifier="SCORE" cardinality="single" baseType="float"><defaultValue><value>0</value></defaultValue></outcomeDeclaration>`,
    `<outcomeDeclaration identifier="MAXSCORE" cardinality="single" baseType="float"><defaultValue><value>${Number(item.marks) || 0}</value></defaultValue></outcomeDeclaration>`,
    responseDeclaration(item),
    rubricXml(item),
    bodyXml(item),
    metadata,
    `</assessmentItem>`,
  ].join('');
}

export function exportQtiAssessment(assessment: QtiAssessment): QtiPackage {
  const items: Record<string, string> = {};
  for (const item of assessment.items) items[item.id] = exportQtiItem(item);

  const itemRefs = assessment.items.map((item) => `<assessmentItemRef identifier="${escapeXml(item.id)}" href="items/${escapeXml(item.id)}.xml" />`).join('');
  const test = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<assessmentTest ${QTI_NAMESPACES} identifier="${escapeXml(assessment.id)}" title="${escapeXml(assessment.title)}">`,
    `<testPart identifier="part_1" navigationMode="linear" submissionMode="individual">`,
    `<assessmentSection identifier="section_1" title="${escapeXml(assessment.title)}" visible="true">`,
    itemRefs,
    `</assessmentSection>`,
    `</testPart>`,
    `</assessmentTest>`,
  ].join('');

  const resources = Object.keys(items)
    .map((id) => `<resource identifier="${escapeXml(id)}" type="imsqti_item_xmlv2p1" href="items/${escapeXml(id)}.xml"><file href="items/${escapeXml(id)}.xml" /></resource>`)
    .join('');
  const manifest = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<manifest xmlns="http://www.imsglobal.org/xsd/imscp_v1p1" identifier="${escapeXml(assessment.id)}">`,
    `<metadata><schema>QTIv2.1</schema><schemaversion>2.1</schemaversion></metadata>`,
    `<organizations />`,
    `<resources>`,
    `<resource identifier="${escapeXml(assessment.id)}_test" type="imsqti_test_xmlv2p1" href="assessment.xml"><file href="assessment.xml" /></resource>`,
    resources,
    `</resources>`,
    `</manifest>`,
  ].join('');
  return { manifest, test, items };
}

/* ------------------------------- QTI import ------------------------------- */

function parseRubric(node: XmlNode | null): QtiRubricRow[] {
  if (!node) return [];
  const rows: QtiRubricRow[] = [];
  for (const row of findAll(node, 'tr')) {
    const cells = row.children.filter((child) => child.name === 'td').map(textOf);
    if (cells.length < 2) continue;
    rows.push({ criterion: cells[0], maxMarks: Number(cells[1]) || 0, descriptor: cells[2] || '' });
  }
  return rows;
}

function parseDiagram(node: XmlNode | null): { diagramSvg?: string; diagramSeed?: string } {
  if (!node) return {};
  const svg = node.children.find((child) => child.name === 'svg');
  if (!svg) return { diagramSeed: attr(node, 'data-pcg64-seed') || undefined };
  const serialize = (element: XmlNode): string => {
    const attrs = Object.entries(element.attrs)
      .map(([key, value]) => ` ${key}="${escapeXml(value)}"`)
      .join('');
    const children = element.children.map(serialize).join('');
    const text = element.text ? escapeXml(element.text) : '';
    return `<${element.name}${attrs}>${text}${children}</${element.name}>`;
  };
  return { diagramSvg: serialize(svg), diagramSeed: attr(node, 'data-pcg64-seed') || undefined };
}

export function importQtiItem(xml: string): QtiItem {
  const root = parseXml(xml);
  if (root.name !== 'assessmentItem') throw new Error(`Expected assessmentItem, got ${root.name}.`);
  const body = findFirst(root, 'itemBody');
  const choice = findFirst(root, 'choiceInteraction');
  const extended = findFirst(root, 'extendedTextInteraction');
  const entry = findFirst(root, 'textEntryInteraction');
  const response = root.children.find((child) => child.name === 'responseDeclaration' && child.attrs.identifier === 'RESPONSE') || null;
  const correctResponseNode = findFirst(response, 'correctResponse');
  const correct = textOf(findFirst(correctResponseNode, 'value'));
  const correctBaseType = attr(response, 'baseType');
  const options = findAll(choice, 'simpleChoice').map(textOf);
  const correctChoice = correct.startsWith('choice_') ? Number(correct.slice('choice_'.length)) : undefined;
  const stimulusNode = findAll(body, 'div').find((node) => node.attrs.class === 'papertrail-stimulus') || null;
  const diagramNode = findAll(body, 'div').find((node) => node.attrs.class === 'papertrail-diagram') || null;
  const { diagramSvg, diagramSeed } = parseDiagram(diagramNode);
  const prompt = findAll(body, 'p').map(textOf).join('\n').trim();
  const questionType: QtiQuestionType = choice
    ? options.length === 2 && options.every((option) => /^(true|false)$/i.test(option))
      ? 'true_false'
      : 'multiple_choice'
    : extended
      ? 'extended_text'
      : correctBaseType === 'float'
        ? 'numeric'
        : 'short_answer';
  const metadata: Record<string, string> = {};
  for (const node of root.children.filter((child) => child.name === 'papertrail:meta' || child.attrs.key)) {
    const key = attr(node, 'key');
    if (key) metadata[key] = textOf(node);
  }
  const maxScoreNode = findAll(root, 'outcomeDeclaration').find((node) => node.attrs.identifier === 'MAXSCORE') || null;
  return {
    id: attr(root, 'identifier'),
    title: attr(root, 'title'),
    prompt,
    questionType,
    marks: Number(textOf(findFirst(maxScoreNode, 'value'))) || 0,
    options,
    correctOptionIndex: correctChoice,
    correctAnswer: correctChoice === undefined && correct ? correct : undefined,
    stimulus: stimulusNode ? { title: attr(stimulusNode, 'data-title'), text: textOf(stimulusNode) } : undefined,
    diagramSvg,
    diagramSeed,
    rubric: parseRubric(findFirst(root, 'rubricBlock')),
    metadata,
  };
}

export function importQtiAssessment(pkg: Pick<QtiPackage, 'test' | 'items'> & { manifest?: string }): QtiAssessment {
  const test = parseXml(pkg.test);
  if (test.name !== 'assessmentTest') throw new Error(`Expected assessmentTest, got ${test.name}.`);
  const ids = findAll(test, 'assessmentItemRef').map((node) => attr(node, 'identifier'));
  const items = ids
    .map((id) => pkg.items[id])
    .filter((xml): xml is string => Boolean(xml))
    .map(importQtiItem);
  const manifest = pkg.manifest ? parseXml(pkg.manifest) : null;
  return {
    id: attr(test, 'identifier'),
    title: attr(test, 'title'),
    items,
    metadata: manifest ? { manifestId: attr(manifest, 'identifier') } : {},
  };
}

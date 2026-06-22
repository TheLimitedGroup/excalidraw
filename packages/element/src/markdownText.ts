import {
  FONT_FAMILY,
  applyDarkModeFilter,
  getFontFamilyString,
  getVerticalOffset,
} from "@excalidraw/common";

import type { StaticCanvasRenderConfig } from "@excalidraw/excalidraw/scene/types";

import { getLineHeightInPx } from "./textMeasurements";

import type { ExcalidrawTextElement } from "./types";

export const MARKDOWN_TEXT_ELEMENT_CUSTOM_DATA_KEY = "markdownText";

type MarkdownSpan = {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  code?: boolean;
};

type MarkdownTask = {
  checked: boolean;
};

type MarkdownTableAlign = "left" | "center" | "right";

type MarkdownTableRow = {
  id: string;
  cells: MarkdownSpan[][];
  aligns: MarkdownTableAlign[];
  isHeader: boolean;
  columnCount: number;
};

type MarkdownLine = {
  spans: MarkdownSpan[];
  prefix: string;
  task?: MarkdownTask;
  table?: MarkdownTableRow;
  sourceLineIndex: number;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  code: boolean;
  lineHeightPx: number;
};

type WrappedMarkdownLine = Omit<MarkdownLine, "prefix"> & {
  spans: MarkdownSpan[];
};

type MarkdownTaskBounds = {
  x: number;
  y: number;
  size: number;
  sourceLineIndex: number;
};

type MarkdownLayoutLine = WrappedMarkdownLine & {
  baseline: number;
  lineWidth: number;
  tableLayout?: {
    columnWidths: number[];
    padding: number;
    tableWidth: number;
  };
  taskCheckboxBounds: MarkdownTaskBounds | null;
  x: number;
  y: number;
};

type MarkdownLayout = {
  lines: MarkdownLayoutLine[];
};

const INLINE_DELIMITERS = ["`", "**", "__", "++", "<u>", "*", "_"];
const MARKDOWN_LAYOUT_CACHE_LIMIT = 100;

const markdownLayoutCache = new Map<
  string,
  {
    layout: MarkdownLayout;
    signature: string;
  }
>();

export const isMarkdownTextElement = (element: ExcalidrawTextElement) => {
  return !!element.customData?.[MARKDOWN_TEXT_ELEMENT_CUSTOM_DATA_KEY];
};

const parseInlineMarkdown = (text: string): MarkdownSpan[] => {
  const spans: MarkdownSpan[] = [];
  let index = 0;

  const readUntil = (delimiter: string) => {
    const end = text.indexOf(delimiter, index + delimiter.length);

    if (end === -1) {
      return null;
    }

    const value = text.slice(index + delimiter.length, end);
    index = end + delimiter.length;
    return value;
  };

  while (index < text.length) {
    if (text.startsWith("`", index)) {
      const value = readUntil("`");
      if (value !== null) {
        spans.push({ text: value, code: true });
        continue;
      }
    }

    if (text.startsWith("**", index)) {
      const value = readUntil("**");
      if (value !== null) {
        spans.push({ text: value, bold: true });
        continue;
      }
    }

    if (text.startsWith("__", index)) {
      const value = readUntil("__");
      if (value !== null) {
        spans.push({ text: value, bold: true });
        continue;
      }
    }

    if (text.startsWith("++", index)) {
      const value = readUntil("++");
      if (value !== null) {
        spans.push({ text: value, underline: true });
        continue;
      }
    }

    if (text.startsWith("<u>", index)) {
      const end = text.indexOf("</u>", index + 3);
      if (end !== -1) {
        spans.push({
          text: text.slice(index + 3, end),
          underline: true,
        });
        index = end + 4;
        continue;
      }
    }

    if (text.startsWith("*", index)) {
      const value = readUntil("*");
      if (value !== null) {
        spans.push({ text: value, italic: true });
        continue;
      }
    }

    if (text.startsWith("_", index)) {
      const value = readUntil("_");
      if (value !== null) {
        spans.push({ text: value, italic: true });
        continue;
      }
    }

    let nextDelimiter = text.length;
    for (const delimiter of INLINE_DELIMITERS) {
      const found = text.indexOf(delimiter, index + 1);
      if (found !== -1) {
        nextDelimiter = Math.min(nextDelimiter, found);
      }
    }

    spans.push({ text: text.slice(index, nextDelimiter) });
    index = nextDelimiter;
  }

  return spans.length ? spans : [{ text }];
};

const parseMarkdownTableCells = (line: string) => {
  const trimmedLine = line.trim();

  if (!trimmedLine.includes("|")) {
    return null;
  }

  const normalizedLine = trimmedLine.replace(/^\|/, "").replace(/\|$/, "");
  const cells = normalizedLine.split("|").map((cell) => cell.trim());

  return cells.length >= 2 ? cells : null;
};

const isMarkdownTableSeparator = (cells: string[]) => {
  return cells.every((cell) => /^:?-{3,}:?$/.test(cell.trim()));
};

const getMarkdownTableAligns = (separatorCells: string[]) => {
  return separatorCells.map((cell): MarkdownTableAlign => {
    const trimmedCell = cell.trim();

    if (trimmedCell.startsWith(":") && trimmedCell.endsWith(":")) {
      return "center";
    }

    if (trimmedCell.endsWith(":")) {
      return "right";
    }

    return "left";
  });
};

const parseMarkdownTable = (rawLines: string[], startIndex: number) => {
  const headerCells = parseMarkdownTableCells(rawLines[startIndex] ?? "");
  const separatorCells = parseMarkdownTableCells(
    rawLines[startIndex + 1] ?? "",
  );

  if (
    !headerCells ||
    !separatorCells ||
    headerCells.length !== separatorCells.length ||
    !isMarkdownTableSeparator(separatorCells)
  ) {
    return null;
  }

  const columnCount = headerCells.length;
  const aligns = getMarkdownTableAligns(separatorCells);
  const rows = [
    {
      cells: headerCells,
      isHeader: true,
      sourceLineIndex: startIndex,
    },
  ];

  let lineIndex = startIndex + 2;
  while (lineIndex < rawLines.length) {
    const cells = parseMarkdownTableCells(rawLines[lineIndex]);

    if (!cells || cells.length !== columnCount) {
      break;
    }

    rows.push({
      cells,
      isHeader: false,
      sourceLineIndex: lineIndex,
    });
    lineIndex++;
  }

  return {
    id: `table:${startIndex}`,
    lineCount: lineIndex - startIndex,
    rows: rows.map((row) => ({
      ...row,
      cells: row.cells.map((cell) => parseInlineMarkdown(cell)),
      aligns,
      columnCount,
    })),
  };
};

const getStyledFontString = ({
  bold,
  italic,
  code,
  fontFamily,
  fontSize,
}: {
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  fontFamily: ExcalidrawTextElement["fontFamily"];
  fontSize: number;
}) => {
  const styles = [
    italic ? "italic" : "",
    bold ? "bold" : "",
    `${fontSize}px`,
    getFontFamilyString({
      fontFamily: code ? FONT_FAMILY.Cascadia : fontFamily,
    }),
  ].filter(Boolean);

  return styles.join(" ");
};

const getMarkdownLines = (element: ExcalidrawTextElement): MarkdownLine[] => {
  const rawLines = element.originalText.replace(/\r\n?/g, "\n").split("\n");
  const baseLineHeightPx = getLineHeightInPx(
    element.fontSize,
    element.lineHeight,
  );
  const lines: MarkdownLine[] = [];
  const skippedTableLineIndexes = new Set<number>();
  let isCodeBlock = false;

  rawLines.forEach((rawLine, sourceLineIndex) => {
    if (skippedTableLineIndexes.has(sourceLineIndex)) {
      return;
    }

    if (/^```/.test(rawLine.trim())) {
      isCodeBlock = !isCodeBlock;
      return;
    }

    if (isCodeBlock) {
      lines.push({
        spans: [{ text: rawLine }],
        prefix: "",
        sourceLineIndex,
        fontSize: element.fontSize,
        bold: false,
        italic: false,
        code: true,
        lineHeightPx: baseLineHeightPx,
      });
      return;
    }

    const table = parseMarkdownTable(rawLines, sourceLineIndex);
    if (table) {
      for (
        let skippedLineIndex = sourceLineIndex + 1;
        skippedLineIndex < sourceLineIndex + table.lineCount;
        skippedLineIndex++
      ) {
        skippedTableLineIndexes.add(skippedLineIndex);
      }

      for (const row of table.rows) {
        lines.push({
          spans: [],
          prefix: "",
          table: {
            id: table.id,
            cells: row.cells,
            aligns: row.aligns,
            isHeader: row.isHeader,
            columnCount: row.columnCount,
          },
          sourceLineIndex: row.sourceLineIndex,
          fontSize: element.fontSize,
          bold: row.isHeader,
          italic: false,
          code: false,
          lineHeightPx: Math.max(
            baseLineHeightPx * 1.25,
            element.fontSize * 1.65,
          ),
        });
      }
      return;
    }

    const heading = /^(#{1,3})\s+(.+)$/.exec(rawLine);
    if (heading) {
      const level = heading[1].length;
      const fontSize =
        level === 1
          ? element.fontSize * 1.7
          : level === 2
          ? element.fontSize * 1.4
          : element.fontSize * 1.18;

      lines.push({
        spans: parseInlineMarkdown(heading[2]),
        prefix: "",
        sourceLineIndex,
        fontSize,
        bold: true,
        italic: false,
        code: false,
        lineHeightPx: Math.max(baseLineHeightPx, fontSize * element.lineHeight),
      });
      return;
    }

    const taskListItem = /^(\s*)[-*+]\s+\[([ xX])\]\s*(.*)$/.exec(rawLine);
    if (taskListItem) {
      lines.push({
        spans: parseInlineMarkdown(taskListItem[3]),
        prefix: taskListItem[1],
        task: { checked: taskListItem[2].toLowerCase() === "x" },
        sourceLineIndex,
        fontSize: element.fontSize,
        bold: false,
        italic: false,
        code: false,
        lineHeightPx: baseLineHeightPx,
      });
      return;
    }

    const unorderedListItem = /^(\s*)[-*+]\s+(.+)$/.exec(rawLine);
    if (unorderedListItem) {
      lines.push({
        spans: parseInlineMarkdown(unorderedListItem[2]),
        prefix: `${unorderedListItem[1]}- `,
        sourceLineIndex,
        fontSize: element.fontSize,
        bold: false,
        italic: false,
        code: false,
        lineHeightPx: baseLineHeightPx,
      });
      return;
    }

    const orderedListItem = /^(\s*)(\d+)\.\s+(.+)$/.exec(rawLine);
    if (orderedListItem) {
      lines.push({
        spans: parseInlineMarkdown(orderedListItem[3]),
        prefix: `${orderedListItem[1]}${orderedListItem[2]}. `,
        sourceLineIndex,
        fontSize: element.fontSize,
        bold: false,
        italic: false,
        code: false,
        lineHeightPx: baseLineHeightPx,
      });
      return;
    }

    const blockquote = /^>\s?(.*)$/.exec(rawLine);
    if (blockquote) {
      lines.push({
        spans: parseInlineMarkdown(blockquote[1]),
        prefix: "> ",
        sourceLineIndex,
        fontSize: element.fontSize,
        bold: false,
        italic: true,
        code: false,
        lineHeightPx: baseLineHeightPx,
      });
      return;
    }

    lines.push({
      spans: rawLine ? parseInlineMarkdown(rawLine) : [{ text: "" }],
      prefix: "",
      sourceLineIndex,
      fontSize: element.fontSize,
      bold: false,
      italic: false,
      code: false,
      lineHeightPx: baseLineHeightPx,
    });
  });

  return lines;
};

const getTaskCheckboxSize = (fontSize: number) => {
  return Math.max(6, fontSize * 0.72);
};

const getTaskMarkerWidth = (fontSize: number) => {
  return getTaskCheckboxSize(fontSize) + Math.max(4, fontSize * 0.35);
};

const measureMarkdownLine = (
  context: CanvasRenderingContext2D,
  element: ExcalidrawTextElement,
  line: MarkdownLine | WrappedMarkdownLine,
) => {
  let width = 0;

  if ("prefix" in line) {
    context.font = getStyledFontString({
      bold: line.bold,
      italic: line.italic,
      code: line.code,
      fontFamily: element.fontFamily,
      fontSize: line.fontSize,
    });
    width += context.measureText(line.prefix).width;
  }

  if (line.task) {
    width += getTaskMarkerWidth(line.fontSize);
  }

  for (const span of line.spans) {
    context.font = getStyledFontString({
      bold: line.bold || span.bold,
      italic: line.italic || span.italic,
      code: line.code || span.code,
      fontFamily: element.fontFamily,
      fontSize: line.fontSize,
    });
    width += context.measureText(span.text).width;
  }

  return width;
};

const measureSpanText = (
  context: CanvasRenderingContext2D,
  element: ExcalidrawTextElement,
  line: MarkdownLine,
  span: MarkdownSpan,
  text: string,
) => {
  context.font = getStyledFontString({
    bold: line.bold || span.bold,
    italic: line.italic || span.italic,
    code: line.code || span.code,
    fontFamily: element.fontFamily,
    fontSize: line.fontSize,
  });

  return context.measureText(text).width;
};

const measureMarkdownSpans = (
  context: CanvasRenderingContext2D,
  element: ExcalidrawTextElement,
  line: MarkdownLine | WrappedMarkdownLine,
  spans: MarkdownSpan[],
) => {
  let width = 0;

  for (const span of spans) {
    context.font = getStyledFontString({
      bold: line.bold || span.bold,
      italic: line.italic || span.italic,
      code: line.code || span.code,
      fontFamily: element.fontFamily,
      fontSize: line.fontSize,
    });
    width += context.measureText(span.text).width;
  }

  return width;
};

const hasSameSpanStyle = (a: MarkdownSpan, b: MarkdownSpan) => {
  return (
    !!a.bold === !!b.bold &&
    !!a.italic === !!b.italic &&
    !!a.underline === !!b.underline &&
    !!a.code === !!b.code
  );
};

const appendSpanText = (
  spans: MarkdownSpan[],
  span: MarkdownSpan,
  text: string,
) => {
  if (!text) {
    return;
  }

  const last = spans[spans.length - 1];
  if (last && hasSameSpanStyle(last, span)) {
    last.text += text;
  } else {
    spans.push({ ...span, text });
  }
};

const trimTrailingWhitespace = (spans: MarkdownSpan[]) => {
  const trimmedSpans = spans.map((span) => ({ ...span }));

  while (trimmedSpans.length) {
    const last = trimmedSpans[trimmedSpans.length - 1];
    const trimmedText = last.text.trimEnd();

    if (trimmedText) {
      last.text = trimmedText;
      break;
    }

    trimmedSpans.pop();
  }

  return trimmedSpans;
};

const splitTextIntoWrapTokens = (text: string) => {
  return text.match(/\s+|[^\s]+/g) ?? [text];
};

const wrapOversizedToken = (
  context: CanvasRenderingContext2D,
  element: ExcalidrawTextElement,
  line: MarkdownLine,
  span: MarkdownSpan,
  token: string,
  maxWidth: number,
) => {
  const wrappedLines: MarkdownSpan[][] = [];
  let currentSpans: MarkdownSpan[] = [];
  let currentWidth = 0;

  for (const char of Array.from(token)) {
    const charWidth = measureSpanText(context, element, line, span, char);

    if (currentSpans.length && currentWidth + charWidth > maxWidth) {
      wrappedLines.push(currentSpans);
      currentSpans = [];
      currentWidth = 0;
    }

    appendSpanText(currentSpans, span, char);
    currentWidth += charWidth;
  }

  return { wrappedLines, currentSpans, currentWidth };
};

const wrapMarkdownLine = (
  context: CanvasRenderingContext2D,
  element: ExcalidrawTextElement,
  line: MarkdownLine,
): WrappedMarkdownLine[] => {
  if (line.table) {
    return [line];
  }

  const maxWidth = Math.max(1, element.width);
  const sourceSpans = line.prefix
    ? [{ text: line.prefix }, ...line.spans]
    : line.spans;
  const wrappedLines: WrappedMarkdownLine[] = [];
  let currentSpans: MarkdownSpan[] = [];
  let currentWidth = 0;

  const createWrappedLine = (spans: MarkdownSpan[]): WrappedMarkdownLine => {
    return {
      ...line,
      task: line.task && !wrappedLines.length ? line.task : undefined,
      spans,
    };
  };

  const getCurrentMaxWidth = () => {
    return Math.max(
      1,
      maxWidth -
        (line.task && !wrappedLines.length
          ? getTaskMarkerWidth(line.fontSize)
          : 0),
    );
  };

  const pushCurrentLine = () => {
    wrappedLines.push(createWrappedLine(trimTrailingWhitespace(currentSpans)));
    currentSpans = [];
    currentWidth = 0;
  };

  for (const span of sourceSpans) {
    const tokens = splitTextIntoWrapTokens(span.text);

    for (const token of tokens) {
      const tokenWidth = measureSpanText(context, element, line, span, token);
      const tokenIsWhitespace = /^\s+$/.test(token);
      const currentMaxWidth = getCurrentMaxWidth();

      if (currentSpans.length && currentWidth + tokenWidth > currentMaxWidth) {
        if (!tokenIsWhitespace) {
          pushCurrentLine();
        } else {
          appendSpanText(currentSpans, span, token);
          currentWidth += tokenWidth;
          continue;
        }
      }

      if (!currentSpans.length && tokenWidth > getCurrentMaxWidth()) {
        const wrappedToken = wrapOversizedToken(
          context,
          element,
          line,
          span,
          token,
          getCurrentMaxWidth(),
        );

        for (const wrappedLine of wrappedToken.wrappedLines) {
          wrappedLines.push(createWrappedLine(wrappedLine));
        }

        currentSpans = wrappedToken.currentSpans;
        currentWidth = wrappedToken.currentWidth;
        continue;
      }

      appendSpanText(currentSpans, span, token);
      currentWidth += tokenWidth;
    }
  }

  if (currentSpans.length || !wrappedLines.length) {
    wrappedLines.push(createWrappedLine(trimTrailingWhitespace(currentSpans)));
  }

  return wrappedLines;
};

const getWrappedMarkdownLines = (
  context: CanvasRenderingContext2D,
  element: ExcalidrawTextElement,
) => {
  return getMarkdownLines(element).flatMap((line) =>
    wrapMarkdownLine(context, element, line),
  );
};

const getMarkdownLayoutSignature = (element: ExcalidrawTextElement) => {
  return [
    element.version,
    element.versionNonce,
    element.originalText.length,
    element.width,
    element.fontSize,
    element.fontFamily,
    element.lineHeight,
    element.textAlign,
  ].join(":");
};

const getTableLayout = (
  context: CanvasRenderingContext2D,
  element: ExcalidrawTextElement,
  tableLines: WrappedMarkdownLine[],
) => {
  const table = tableLines[0]?.table;

  if (!table) {
    return null;
  }

  const padding = Math.max(5, tableLines[0].fontSize * 0.5);
  const columnWidths = Array.from(
    { length: table.columnCount },
    () => tableLines[0].fontSize * 2,
  );

  for (const line of tableLines) {
    if (!line.table) {
      continue;
    }

    line.table.cells.forEach((cell, columnIndex) => {
      const cellWidth =
        measureMarkdownSpans(context, element, line, cell) + padding * 2;
      columnWidths[columnIndex] = Math.max(
        columnWidths[columnIndex],
        cellWidth,
      );
    });
  }

  const naturalTableWidth = columnWidths.reduce((sum, width) => sum + width, 0);
  const maxTableWidth = Math.max(1, element.width);

  if (naturalTableWidth > maxTableWidth) {
    const scale = maxTableWidth / naturalTableWidth;
    for (let index = 0; index < columnWidths.length; index++) {
      columnWidths[index] *= scale;
    }
  }

  return {
    columnWidths,
    padding,
    tableWidth: columnWidths.reduce((sum, width) => sum + width, 0),
  };
};

const renderTaskCheckbox = (
  context: CanvasRenderingContext2D,
  x: number,
  baseline: number,
  line: WrappedMarkdownLine,
) => {
  if (!line.task) {
    return;
  }

  const size = getTaskCheckboxSize(line.fontSize);
  const lineWidth = Math.max(1, line.fontSize / 14);
  const y = baseline - size * 0.82;

  context.save();
  context.lineWidth = lineWidth;
  context.strokeRect(x, y, size, size);

  if (line.task.checked) {
    context.beginPath();
    context.moveTo(x + size * 0.22, y + size * 0.54);
    context.lineTo(x + size * 0.42, y + size * 0.74);
    context.lineTo(x + size * 0.8, y + size * 0.28);
    context.stroke();
  }

  context.restore();
};

const getTaskCheckboxX = (
  context: CanvasRenderingContext2D,
  element: ExcalidrawTextElement,
  line: WrappedMarkdownLine,
  lineX: number,
) => {
  const firstSpan = line.spans[0];
  const leadingWhitespace = firstSpan?.text.match(/^\s+/)?.[0] ?? "";

  if (!leadingWhitespace || !firstSpan) {
    return lineX;
  }

  context.font = getStyledFontString({
    bold: line.bold || firstSpan.bold,
    italic: line.italic || firstSpan.italic,
    code: line.code || firstSpan.code,
    fontFamily: element.fontFamily,
    fontSize: line.fontSize,
  });

  return lineX + context.measureText(leadingWhitespace).width;
};

const getTaskCheckboxBounds = (
  context: CanvasRenderingContext2D,
  element: ExcalidrawTextElement,
  line: WrappedMarkdownLine,
  y: number,
  measuredLineWidth?: number,
  measuredLineX?: number,
) => {
  if (!line.task) {
    return null;
  }

  const lineWidth =
    measuredLineWidth ?? measureMarkdownLine(context, element, line);
  const x =
    measuredLineX ??
    (element.textAlign === "center"
      ? (element.width - lineWidth) / 2
      : element.textAlign === "right"
      ? element.width - lineWidth
      : 0);
  const baseline =
    y + getVerticalOffset(element.fontFamily, line.fontSize, line.lineHeightPx);
  const size = getTaskCheckboxSize(line.fontSize);

  return {
    x: getTaskCheckboxX(context, element, line, x),
    y: baseline - size * 0.82,
    size,
  };
};

const createMarkdownLayout = (
  context: CanvasRenderingContext2D,
  element: ExcalidrawTextElement,
): MarkdownLayout => {
  const wrappedLines = getWrappedMarkdownLines(context, element);
  const tableLayouts = new Map<
    string,
    NonNullable<MarkdownLayoutLine["tableLayout"]>
  >();
  const lines: MarkdownLayoutLine[] = [];
  let y = 0;

  for (const line of wrappedLines) {
    const tableLayout =
      line.table &&
      (tableLayouts.get(line.table.id) ??
        getTableLayout(
          context,
          element,
          wrappedLines.filter(
            (candidate) => candidate.table?.id === line.table?.id,
          ),
        ));

    if (line.table && tableLayout && !tableLayouts.has(line.table.id)) {
      tableLayouts.set(line.table.id, tableLayout);
    }

    const lineWidth =
      tableLayout?.tableWidth ?? measureMarkdownLine(context, element, line);
    const x =
      element.textAlign === "center"
        ? (element.width - lineWidth) / 2
        : element.textAlign === "right"
        ? element.width - lineWidth
        : 0;
    const baseline =
      y +
      getVerticalOffset(element.fontFamily, line.fontSize, line.lineHeightPx);
    const taskCheckboxBounds = getTaskCheckboxBounds(
      context,
      element,
      line,
      y,
      lineWidth,
      x,
    );

    lines.push({
      ...line,
      baseline,
      lineWidth,
      tableLayout: tableLayout || undefined,
      taskCheckboxBounds:
        taskCheckboxBounds && line.task
          ? {
              ...taskCheckboxBounds,
              sourceLineIndex: line.sourceLineIndex,
            }
          : null,
      x,
      y,
    });

    y += line.lineHeightPx;
  }

  return { lines };
};

const getMarkdownLayout = (
  context: CanvasRenderingContext2D,
  element: ExcalidrawTextElement,
) => {
  const signature = getMarkdownLayoutSignature(element);
  const cached = markdownLayoutCache.get(element.id);

  if (cached?.signature === signature) {
    return cached.layout;
  }

  const layout = createMarkdownLayout(context, element);
  markdownLayoutCache.set(element.id, { layout, signature });

  if (markdownLayoutCache.size > MARKDOWN_LAYOUT_CACHE_LIMIT) {
    const oldestKey = markdownLayoutCache.keys().next().value;
    if (oldestKey !== undefined) {
      markdownLayoutCache.delete(oldestKey);
    }
  }

  return layout;
};

const markdownHitTestContext =
  typeof document !== "undefined"
    ? document.createElement("canvas").getContext("2d")
    : null;

export const getMarkdownTaskHit = (
  element: ExcalidrawTextElement,
  point: Readonly<{ x: number; y: number }>,
) => {
  if (!markdownHitTestContext) {
    return null;
  }

  const centerX = element.x + element.width / 2;
  const centerY = element.y + element.height / 2;
  const cos = Math.cos(-element.angle);
  const sin = Math.sin(-element.angle);
  const dx = point.x - centerX;
  const dy = point.y - centerY;
  const localPoint = {
    x: dx * cos - dy * sin + element.width / 2,
    y: dx * sin + dy * cos + element.height / 2,
  };

  const hitSlop = Math.max(2, element.fontSize * 0.15);

  for (const line of getMarkdownLayout(markdownHitTestContext, element).lines) {
    const bounds = line.taskCheckboxBounds;

    if (
      bounds &&
      localPoint.x >= bounds.x - hitSlop &&
      localPoint.x <= bounds.x + bounds.size + hitSlop &&
      localPoint.y >= bounds.y - hitSlop &&
      localPoint.y <= bounds.y + bounds.size + hitSlop
    ) {
      return {
        sourceLineIndex: bounds.sourceLineIndex,
      };
    }
  }

  return null;
};

export const toggleMarkdownTask = (
  markdown: string,
  sourceLineIndex: number,
) => {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const line = lines[sourceLineIndex];
  const task = /^(\s*[-*+]\s+\[)([ xX])(\]\s*.*)$/.exec(line ?? "");

  if (!task) {
    return markdown;
  }

  const nextMarker = task[2].toLowerCase() === "x" ? " " : "x";
  lines[sourceLineIndex] = `${task[1]}${nextMarker}${task[3]}`;

  return lines.join("\n");
};

export const renderMarkdownTextElement = (
  element: ExcalidrawTextElement,
  context: CanvasRenderingContext2D,
  renderConfig: StaticCanvasRenderConfig,
) => {
  const color = applyDarkModeFilter(
    element.strokeColor,
    renderConfig.theme === "dark",
  );

  context.save();
  context.textAlign = "left";
  context.fillStyle = color;
  context.strokeStyle = color;

  const lines = getMarkdownLayout(context, element).lines;

  for (const line of lines) {
    if (line.table && line.tableLayout) {
      let cellX = line.x;

      context.save();
      context.lineWidth = Math.max(1, line.fontSize / 18);

      if (line.table.isHeader) {
        context.save();
        context.globalAlpha = 0.08;
        context.fillRect(
          line.x,
          line.y,
          line.tableLayout.tableWidth,
          line.lineHeightPx,
        );
        context.restore();
      }

      line.table.cells.forEach((cell, columnIndex) => {
        const columnWidth = line.tableLayout!.columnWidths[columnIndex];
        const align = line.table!.aligns[columnIndex] ?? "left";
        const cellTextWidth = measureMarkdownSpans(
          context,
          element,
          line,
          cell,
        );
        const textX =
          align === "center"
            ? cellX + (columnWidth - cellTextWidth) / 2
            : align === "right"
            ? cellX + columnWidth - line.tableLayout!.padding - cellTextWidth
            : cellX + line.tableLayout!.padding;

        context.strokeRect(cellX, line.y, columnWidth, line.lineHeightPx);
        context.save();
        context.beginPath();
        context.rect(
          cellX + line.tableLayout!.padding / 2,
          line.y,
          Math.max(1, columnWidth - line.tableLayout!.padding),
          line.lineHeightPx,
        );
        context.clip();

        let cursorX = textX;
        for (const span of cell) {
          context.font = getStyledFontString({
            bold: line.bold || span.bold,
            italic: line.italic || span.italic,
            code: line.code || span.code,
            fontFamily: element.fontFamily,
            fontSize: line.fontSize,
          });
          context.fillText(span.text, cursorX, line.baseline);

          const spanWidth = context.measureText(span.text).width;
          if (span.underline) {
            context.lineWidth = Math.max(1, line.fontSize / 16);
            context.beginPath();
            context.moveTo(cursorX, line.baseline + line.fontSize * 0.08);
            context.lineTo(
              cursorX + spanWidth,
              line.baseline + line.fontSize * 0.08,
            );
            context.stroke();
          }

          cursorX += spanWidth;
        }

        context.restore();
        cellX += columnWidth;
      });

      context.restore();
      continue;
    }

    let cursorX = line.x;
    let spans = line.spans;

    if (line.task) {
      const [firstSpan, ...remainingSpans] = spans;
      const leadingWhitespace = firstSpan?.text.match(/^\s+/)?.[0] ?? "";

      if (leadingWhitespace) {
        context.font = getStyledFontString({
          bold: line.bold || firstSpan.bold,
          italic: line.italic || firstSpan.italic,
          code: line.code || firstSpan.code,
          fontFamily: element.fontFamily,
          fontSize: line.fontSize,
        });
        cursorX += context.measureText(leadingWhitespace).width;
        spans = [
          {
            ...firstSpan,
            text: firstSpan.text.slice(leadingWhitespace.length),
          },
          ...remainingSpans,
        ].filter((span) => span.text);
      }

      renderTaskCheckbox(
        context,
        line.taskCheckboxBounds?.x ??
          getTaskCheckboxX(context, element, line, line.x),
        line.baseline,
        line,
      );
      cursorX += getTaskMarkerWidth(line.fontSize);
    }

    for (const span of spans) {
      context.font = getStyledFontString({
        bold: line.bold || span.bold,
        italic: line.italic || span.italic,
        code: line.code || span.code,
        fontFamily: element.fontFamily,
        fontSize: line.fontSize,
      });
      context.fillText(span.text, cursorX, line.baseline);

      const spanWidth = context.measureText(span.text).width;
      if (span.underline) {
        context.lineWidth = Math.max(1, line.fontSize / 16);
        context.beginPath();
        context.moveTo(cursorX, line.baseline + line.fontSize * 0.08);
        context.lineTo(
          cursorX + spanWidth,
          line.baseline + line.fontSize * 0.08,
        );
        context.stroke();
      }

      cursorX += spanWidth;
    }
  }

  context.restore();
};

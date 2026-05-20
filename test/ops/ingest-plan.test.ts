import { describe, it, expect } from "vitest";
import {
  parseIngestPlan,
  repairJsonControlChars,
  IngestPlanParseError,
} from "../../src/ops/ingest-plan.js";

function makeValidPlanText(content: string): string {
  const page = {
    path: "wiki/entities/test-entity.md",
    action: "create",
    title: "Test Entity",
    kind: "entity",
    summary: "A test entity.",
    content,
    sources: ["[[raw/test-source]]"],
    tags: ["test"],
  };
  // JSON.stringify は改行を必ず \n にエスケープするので、生改行入りの JSON を
  // 自作するためにここではテンプレートリテラルで手書きする。
  return [
    '{',
    '  "pages": [',
    '    {',
    `      "path": "${page.path}",`,
    `      "action": "${page.action}",`,
    `      "title": "${page.title}",`,
    `      "kind": "${page.kind}",`,
    `      "summary": "${page.summary}",`,
    `      "content": "${content}",`,
    `      "sources": ["${page.sources[0]}"],`,
    `      "tags": ["${page.tags[0]}"]`,
    '    }',
    '  ],',
    '  "contradictions": []',
    '}',
  ].join("\n");
}

describe("repairJsonControlChars", () => {
  it("制御文字がなければ元と完全一致を返す", () => {
    const input = '{"a":"hello","b":42}';
    expect(repairJsonControlChars(input)).toBe(input);
    expect(JSON.parse(repairJsonControlChars(input))).toEqual({ a: "hello", b: 42 });
  });

  it("文字列内の生 LF / CR / TAB をエスケープして parse 可能にする", () => {
    const raw = '{"content":"line1\nline2\tend\rfin"}';
    // 素の JSON.parse は失敗する
    expect(() => JSON.parse(raw)).toThrow(SyntaxError);
    const repaired = repairJsonControlChars(raw);
    const parsed = JSON.parse(repaired) as { content: string };
    expect(parsed.content).toBe("line1\nline2\tend\rfin");
  });

  it("文字列外 (構造内) の改行は触らない", () => {
    const raw = '{"a":"x",\n"b":"y"}';
    // 構造内の改行は JSON 仕様上 whitespace として許容され、もともとパース可
    const repaired = repairJsonControlChars(raw);
    expect(repaired).toBe(raw);
    expect(JSON.parse(repaired)).toEqual({ a: "x", b: "y" });
  });

  it("バックスラッシュエスケープされたクォートを quote と誤判定しない", () => {
    // 文字列値 `say "hi"\nnext` を含む JSON
    const raw = '{"s":"say \\"hi\\"\nnext"}';
    // raw の中の \n は実改行 → 文字列内なのでエスケープされるべき
    const repaired = repairJsonControlChars(raw);
    const parsed = JSON.parse(repaired) as { s: string };
    expect(parsed.s).toBe('say "hi"\nnext');
  });

  it("文字列内の不正なバックスラッシュエスケープ (\\_) を \\\\_ に二重化する", () => {
    const input = String.raw`{"a":"CC\_OCR"}`;
    // 素の JSON.parse は Bad escaped character で失敗する
    expect(() => JSON.parse(input)).toThrow(SyntaxError);
    const repaired = repairJsonControlChars(input);
    const parsed = JSON.parse(repaired) as { a: string };
    expect(parsed.a).toBe(String.raw`CC\_OCR`);
  });

  it("有効な \\n エスケープは変更しない", () => {
    const input = String.raw`{"a":"line\nbreak"}`;
    const repaired = repairJsonControlChars(input);
    expect(repaired).toBe(input);
    expect((JSON.parse(repaired) as { a: string }).a).toBe("line\nbreak");
  });

  it("文字列内の markdown 風エスケープ (\\. \\# \\_) をまとめて二重化する", () => {
    const input = String.raw`{"a":"v1\.2","b":"\#tag","c":"x\_y"}`;
    const repaired = repairJsonControlChars(input);
    const parsed = JSON.parse(repaired) as { a: string; b: string; c: string };
    expect(parsed.a).toBe(String.raw`v1\.2`);
    expect(parsed.b).toBe(String.raw`\#tag`);
    expect(parsed.c).toBe(String.raw`x\_y`);
  });
});

describe("parseIngestPlan", () => {
  it("正常な JSON は救済を経由せず parse 成功する", () => {
    const text = makeValidPlanText("# Title\n\nbody");
    const plan = parseIngestPlan(text);
    expect(plan.pages).toHaveLength(1);
    expect(plan.pages[0]!.content).toBe("# Title\n\nbody");
  });

  it("文字列内に生改行が混じっていても救済パスで parse 成功する", () => {
    // JSON.stringify では再現できないため、生改行入りで組み立てる
    const text = makeValidPlanText("line1\nline2");
    // 素の JSON.parse はここで失敗する想定
    expect(() => JSON.parse(text)).toThrow(SyntaxError);
    const plan = parseIngestPlan(text);
    expect(plan.pages[0]!.content).toBe("line1\nline2");
  });

  it("文字列内に markdown 風 \\_ が混じっていても救済パスで parse 成功する", () => {
    // content に \_ を埋めた valid IngestPlan
    const text = makeValidPlanText(String.raw`CC\_OCR section`);
    expect(() => JSON.parse(text)).toThrow(SyntaxError);
    const plan = parseIngestPlan(text);
    expect(plan.pages[0]!.content).toBe(String.raw`CC\_OCR section`);
  });

  it("救済不能な不完全 JSON は IngestPlanParseError を投げる", () => {
    const broken = '{"pages": [';
    expect(() => parseIngestPlan(broken)).toThrow(IngestPlanParseError);
  });
});

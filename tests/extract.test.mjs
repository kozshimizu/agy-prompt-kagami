import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  listConversationsFromService,
  normalizeConversation,
  parseIdList,
} from "../skills/prompt-kagami/scripts/discover.mjs";
import {
  buildClassificationBatches,
  extractSessionTranscript,
  extractTailHint,
  extractUserRequest,
  formatLocalDateTime,
} from "../skills/prompt-kagami/scripts/extract.mjs";

test("extractUserRequest extracts <USER_REQUEST> cleanly and strips metadata wrappers", () => {
  const entry = {
    source: "USER_EXPLICIT",
    type: "USER_INPUT",
    content:
      "<USER_REQUEST>\n設計だけ議論しよう\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: 2026-12-02\n</ADDITIONAL_METADATA>",
  };
  const res = extractUserRequest(entry);
  assert.equal(res.text, "設計だけ議論しよう");
  assert.equal(res.charLen, 9);
  assert.equal(res.hasImage, false);
  assert.equal(res.isImageOnly, false);
});

test("extractUserRequest handles image-only submissions with charLen 0 and hasImage true", () => {
  const emptyTag = extractUserRequest({
    source: "USER_EXPLICIT",
    type: "USER_INPUT",
    content: "<USER_REQUEST>\n   \n</USER_REQUEST>\n<ADDITIONAL_METADATA>x</ADDITIONAL_METADATA>",
  });
  assert.equal(emptyTag.charLen, 0);
  assert.equal(emptyTag.hasImage, true);
  assert.equal(emptyTag.isImageOnly, true);

  const placeholderAndField = extractUserRequest({
    source: "USER_EXPLICIT",
    type: "USER_INPUT",
    images: [{ mimeType: "image/png" }],
    content: "<USER_REQUEST>\n[Image]\n</USER_REQUEST>",
  });
  assert.equal(placeholderAndField.charLen, 0);
  assert.equal(placeholderAndField.hasImage, true);
  assert.equal(placeholderAndField.isImageOnly, true);

  const textWithImage = extractUserRequest({
    source: "USER_EXPLICIT",
    type: "USER_INPUT",
    content:
      "<USER_REQUEST>\nここズレてる\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe user has uploaded 1 image(s):\n- /tmp/img.jpg\n</ADDITIONAL_METADATA>",
  });
  assert.equal(textWithImage.text, "ここズレてる");
  assert.equal(textWithImage.charLen, 6);
  assert.equal(textWithImage.hasImage, true);
  assert.equal(textWithImage.isImageOnly, false);
});

test("formatLocalDateTime converts UTC timestamps across midnight into JST", () => {
  const res = formatLocalDateTime("2026-11-30T16:30:00Z", "Asia/Tokyo");
  assert.equal(res.localDate, "2026-12-01");
  assert.equal(res.localHour, 1);
});

test("extractSessionTranscript restores truncated content from transcript_full.jsonl, skips tool-only planner hints, and sums cached+uncached context tokens", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "kagami-extract-test-"));
  try {
    const transcriptPath = path.join(tmpDir, "transcript.jsonl");
    const fullPath = path.join(tmpDir, "transcript_full.jsonl");

    const longBody = "あ".repeat(500);
    const compactLines = [
      JSON.stringify({
        step_index: 0,
        source: "USER_EXPLICIT",
        type: "USER_INPUT",
        created_at: "2026-11-30T15:10:00Z",
        content: "<USER_REQUEST>\n設計相談\n</USER_REQUEST>",
      }),
      JSON.stringify({
        step_index: 1,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        model: "gemini-4-neon-xhigh",
        input_tokens: 15000,
        cache_read_tokens: 0,
        output_tokens: 400,
        content: "案Aと案Bのどちらで進めますか？",
      }),
      JSON.stringify({
        step_index: 2,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        model: "gemini-4-neon-xhigh",
        input_tokens: 5000,
        cache_read_tokens: 20000,
        output_tokens: 120,
        thinking: "tool call only without visible content",
        tool_calls: [{ name: "read_file", args: {} }],
      }),
      JSON.stringify({
        step_index: 3,
        source: "USER_EXPLICIT",
        type: "USER_INPUT",
        created_at: "2026-11-30T15:20:00Z",
        content: "<USER_REQUEST>\n<truncated>\n</USER_REQUEST>",
        truncated_fields: ["content"],
      }),
      JSON.stringify({
        step_index: 4,
        source: "USER_EXPLICIT",
        type: "USER_INPUT",
        created_at: "2026-11-30T15:25:00Z",
        content: "<USER_REQUEST></USER_REQUEST>",
      }),
    ];

    const fullLines = [
      JSON.stringify({
        step_index: 3,
        source: "USER_EXPLICIT",
        type: "USER_INPUT",
        created_at: "2026-11-30T15:20:00Z",
        content: `<USER_REQUEST>\n${longBody}\n</USER_REQUEST>`,
      }),
    ];

    fs.writeFileSync(transcriptPath, compactLines.join("\n") + "\n", "utf8");
    fs.writeFileSync(fullPath, fullLines.join("\n") + "\n", "utf8");

    const { session, turns } = await extractSessionTranscript(
      { id: "sess-1", title: "Test Session" },
      transcriptPath,
      fullPath,
      { timeZone: "Asia/Tokyo", hintChars: 100 }
    );

    assert.equal(turns.length, 3);
    assert.equal(turns[0].localDate, "2026-12-01");
    assert.equal(turns[0].prevAiHint, "");

    assert.equal(turns[1].restoredFromFull, true);
    assert.equal(turns[1].charLen, 500);
    assert.equal(turns[1].prevAiHint, "案Aと案Bのどちらで進めますか？");

    assert.equal(turns[2].isImageOnly, true);
    assert.equal(turns[2].charLen, 0);

    assert.equal(session.initialContextTokens, 15000);
    assert.equal(session.peakContextTokens, 25000);
    assert.equal(session.textTurns, 2);
    assert.equal(session.imageOnlyTurns, 1);
    assert.equal(session.restoredFromFullCount, 1);

    const batches = buildClassificationBatches(turns, 120);
    assert.equal(batches.length, 1);
    assert.equal(batches[0].items.length, 2);
    assert.deepEqual(
      batches[0].items.map((i) => i.id),
      ["sess-1:0", "sess-1:3"]
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("extractSessionTranscript fails fast if transcript_full.jsonl is missing when truncation exists", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "kagami-failfast-"));
  try {
    const transcriptPath = path.join(tmpDir, "transcript.jsonl");
    fs.writeFileSync(
      transcriptPath,
      JSON.stringify({
        step_index: 0,
        source: "USER_EXPLICIT",
        type: "USER_INPUT",
        created_at: "2026-12-01T00:00:00Z",
        content: "<truncated>",
        truncated_fields: ["content"],
      }) + "\n",
      "utf8"
    );

    await assert.rejects(
      extractSessionTranscript(
        { id: "sess-missing-full" },
        transcriptPath,
        path.join(tmpDir, "transcript_full.jsonl"),
        { timeZone: "Asia/Tokyo" }
      ),
      /missing file/
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("discover helpers paginate ConversationService and normalize titles", async () => {
  assert.deepEqual(parseIdList(" a , , b "), ["a", "b"]);
  assert.equal(
    normalizeConversation({ id: "1", state: { summary: "Auto title" } }).title,
    "Auto title"
  );

  let callCount = 0;
  const fakeFetch = async (_url, init) => {
    callCount++;
    const body = JSON.parse(init.body);
    assert.equal(body.parentConversationId, "");
    assert.equal(body.includeArchived, true);
    if (callCount === 1) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            conversations: [
              { id: "c1", metadata: { rootConversationId: "c1" }, annotations: { title: "First" } },
              { id: "wf-child-1", metadata: { rootConversationId: "c1" }, state: { summary: "Workflow agent" } },
            ],
            nextPageToken: "tok2",
          }),
      };
    }
    assert.equal(body.pageToken, "tok2");
    return {
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          conversations: [
            { id: "c2", metadata: { rootConversationId: "c2" }, annotations: { archived: true }, state: { summary: "Second" } },
          ],
          nextPageToken: "",
        }),
    };
  };

  const list = await listConversationsFromService({
    lsAddress: "localhost:5387",
    csrfToken: "tok",
    projectId: "proj-1",
    fetchImpl: fakeFetch,
  });
  assert.equal(list.length, 2);
  assert.equal(list[1].archived, true);
  assert.equal(extractTailHint("  hello   world  ", 8), "…o world");
});

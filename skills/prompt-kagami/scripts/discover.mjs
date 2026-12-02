/**
 * @fileoverview Read-only workspace conversation discovery for Prompt Kagami.
 *
 * Queries the local Antigravity Language Server `ConversationService/ListConversations`
 * Connect HTTP+JSON endpoint using Node 22 built-in `fetch`, paginating through all
 * top-level interactive conversations (including archived) for the active project.
 *
 * Also supports `--session-ids` for offline / explicit session selection without HTTP.
 * Strictly read-only: never mutates conversations or configuration files.
 */

import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { pathToFileURL } from "node:url";

const MAX_PAGES = 200;
const PAGE_SIZE = 100;

/**
 * Parses a comma-separated ID list into a trimmed, non-empty string array.
 *
 * @param {string | undefined} raw Comma-separated IDs.
 * @returns {string[]}
 */
export function parseIdList(raw) {
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/**
 * Returns true when a `Conversation` record is a top-level human conversation rather than
 * a subagent or `run_workflow` child agent (which sets `rootConversationId !== id` even when
 * `parentConversationId` is unset).
 *
 * @param {Record<string, any>} conv Raw conversation object.
 * @returns {boolean}
 */
export function isRootHumanConversation(conv) {
  const metadata = conv.metadata ?? {};
  if (typeof metadata.parentConversationId === "string" && metadata.parentConversationId.length > 0) {
    return false;
  }
  if (
    typeof metadata.rootConversationId === "string" &&
    metadata.rootConversationId.length > 0 &&
    metadata.rootConversationId !== conv.id
  ) {
    return false;
  }
  return true;
}

/**
 * Normalizes a raw `Conversation` proto-JSON object from `ConversationService`
 * into the minimal read-only manifest entry used by `extract.mjs`.
 *
 * @param {Record<string, any>} conv Raw conversation object.
 * @returns {{ id: string, title: string, projectId: string | null, createTime: string | null, updateTime: string | null, archived: boolean }}
 */
export function normalizeConversation(conv) {
  const annotations = conv.annotations ?? {};
  const state = conv.state ?? {};
  const metadata = conv.metadata ?? {};
  const title =
    (typeof annotations.title === "string" && annotations.title.trim()) ||
    (typeof state.summary === "string" && state.summary.trim()) ||
    "(untitled)";

  return {
    id: String(conv.id),
    title,
    projectId: typeof metadata.projectId === "string" ? metadata.projectId : null,
    createTime: typeof metadata.createTime === "string" ? metadata.createTime : null,
    updateTime: typeof state.updateTime === "string" ? state.updateTime : null,
    archived: Boolean(annotations.archived),
  };
}

/**
 * Lists all top-level conversations for the given project from `ConversationService`.
 * Fails fast on missing env vars, HTTP errors, or malformed responses.
 *
 * @param {{
 *   lsAddress: string,
 *   csrfToken: string,
 *   projectId?: string,
 *   includeArchived?: boolean,
 *   fetchImpl?: typeof fetch
 * }} params Discovery connection parameters.
 * @returns {Promise<Array<{ id: string, title: string, createTime: string | null, updateTime: string | null, archived: boolean }>>}
 */
export async function listConversationsFromService({
  lsAddress,
  csrfToken,
  projectId,
  includeArchived = true,
  fetchImpl = fetch,
}) {
  if (!lsAddress) {
    throw new Error("ANTIGRAVITY_LS_ADDRESS is required to query ConversationService.");
  }
  if (!csrfToken) {
    throw new Error("ANTIGRAVITY_CSRF_TOKEN is required to query ConversationService.");
  }

  const endpoint = `http://${lsAddress}/product.v1.ConversationService/ListConversations`;
  const results = [];
  const seenIds = new Set();
  let pageToken = "";

  for (let page = 0; page < MAX_PAGES; page++) {
    const body = {
      pageSize: PAGE_SIZE,
      includeArchived,
      parentConversationId: "",
    };
    if (projectId) body.projectId = projectId;
    if (pageToken) body.pageToken = pageToken;

    let response;
    try {
      response = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Connect-Protocol-Version": "1",
          "x-antigravity-csrf-token": csrfToken,
        },
        body: JSON.stringify(body),
      });
    } catch (err) {
      throw new Error(
        `Failed to connect to ConversationService at ${endpoint}: ${err.message}. ` +
          `If running inside the terminal sandbox, retry this command with BypassSandbox=true.`
      );
    }

    const rawText = await response.text();
    if (!response.ok) {
      throw new Error(
        `ConversationService/ListConversations returned HTTP ${response.status}: ${rawText.slice(0, 400)}`
      );
    }

    let payload;
    try {
      payload = JSON.parse(rawText);
    } catch (err) {
      throw new Error(`Invalid JSON from ConversationService: ${err.message}`);
    }

    const conversations = Array.isArray(payload.conversations) ? payload.conversations : [];
    for (const conv of conversations) {
      if (!conv || typeof conv.id !== "string" || seenIds.has(conv.id)) continue;
      seenIds.add(conv.id);
      if (!isRootHumanConversation(conv)) continue;
      results.push(normalizeConversation(conv));
    }

    const nextToken = typeof payload.nextPageToken === "string" ? payload.nextPageToken : "";
    if (!nextToken) break;
    if (nextToken === pageToken) {
      throw new Error("ConversationService pagination stalled with repeated nextPageToken.");
    }
    pageToken = nextToken;
  }

  return results;
}

/**
 * CLI entry point.
 *
 * @param {string[]} argv Command-line arguments (excluding node and script path).
 */
export async function main(argv = process.argv.slice(2)) {
  const { values } = parseArgs({
    args: argv,
    options: {
      out: { type: "string" },
      exclude: { type: "string" },
      "session-ids": { type: "string" },
      "project-id": { type: "string" },
      "include-self": { type: "boolean", default: false },
      "no-archived": { type: "boolean", default: false },
    },
    strict: true,
  });

  if (!values.out) {
    throw new Error("Missing required argument: --out <sessions.json>");
  }

  const excludedSet = new Set(parseIdList(values.exclude));
  const selfId = process.env.ANTIGRAVITY_CONVERSATION_ID || "";
  if (!values["include-self"] && selfId) {
    excludedSet.add(selfId);
  }

  const manualIds = parseIdList(values["session-ids"]);
  const projectId = values["project-id"] ?? process.env.ANTIGRAVITY_PROJECT_ID ?? "";
  let source = "conversation-service";
  let sessions;

  if (manualIds.length > 0) {
    source = "manual-ids";
    sessions = manualIds.map((id) => ({
      id,
      title: id,
      createTime: null,
      updateTime: null,
      archived: false,
    }));
  } else {
    sessions = await listConversationsFromService({
      lsAddress: process.env.ANTIGRAVITY_LS_ADDRESS || "",
      csrfToken: process.env.ANTIGRAVITY_CSRF_TOKEN || "",
      projectId,
      includeArchived: !values["no-archived"],
    });
  }

  const filtered = sessions.filter((s) => !excludedSet.has(s.id));
  filtered.sort((a, b) => (a.createTime || "").localeCompare(b.createTime || ""));

  const manifest = {
    schemaVersion: 1,
    discoveredAt: new Date().toISOString(),
    source,
    projectId: projectId || null,
    excludedIds: [...excludedSet],
    totalDiscovered: sessions.length,
    sessions: filtered,
  };

  const outPath = path.resolve(values.out);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");

  console.log(
    `[discover] source=${source} projectId=${projectId || "(all)"} ` +
      `discovered=${sessions.length} excluded=${sessions.length - filtered.length} kept=${filtered.length} -> ${outPath}`
  );
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  main().catch((err) => {
    console.error(`[discover] ERROR: ${err.message}`);
    process.exit(1);
  });
}

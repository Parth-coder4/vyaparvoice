#!/usr/bin/env python3
"""
validate.py (v10.8) — Deterministic Validator, Event-Sourced State Machine, Stage Slicer & Box Renderer
v10.8 adds UI-depth enforcement: ux_ledger shape (S22), companion features (S23), minimum design tokens (S24), UI quality baseline in boxes, screen-aware v0 prompts (P06), UI scan on INTEGRATION (P10).
v10.7.1 audit fixes: argparse crash, path-safe P04, file-aware ui_ticket, ENV from PENDING, STALE prose enforcement, PLAN_FAILED guard, null-safe entries, ux_ledger + Q9-Q12, verify timeout.
Prior fixes:
  1. Full RETRY_PROSE context (ids, endpoints, entities, design_token_keys, tool_allowlist, contract_version).
  2. Broad <placeholder> detection on model_map in S21, targeted leak detection in P07 (allows Promise<Note>).
  3. Word and sentence caps enforced in P02 alongside character limits.
  4. Dynamic GLOBAL_LAW slice extraction from master_prompt_v10_6.txt.
  5. EOF truncation recovery before non-EOF parse error exit, CONTRACT_BUMP entity merging, and raw JSON --qa-fail support.
"""

import argparse
import json
import os
import re
import subprocess
import sys
from collections import defaultdict, deque
from typing import Any, Dict, List, Optional, Set, Tuple

TYPE_ORDER = [
    "SCAFFOLD", "SPIKE", "AUTH", "DATASET", "MOCK",
    "SKELETON", "FEATURE", "QA", "INFRA", "INTEGRATION", "DEMO",
]
TYPE_RANK = {t: i for i, t in enumerate(TYPE_ORDER)}

PREFIX_MAP = {
    "SCAFFOLD": "SCAFF-", "SPIKE": "SPIKE-", "AUTH": "AUTH-",
    "DATASET": "DATA-", "MOCK": "MOCK-", "SKELETON": "SKEL-",
    "FEATURE": "FEAT-", "QA": "QA-", "INFRA": "INFRA-",
    "INTEGRATION": "INTEG-", "DEMO": "DEMO-",
}

VALID_TIERS = {"MVP", "STRETCH"}
VALID_LAYERS = {"FRONTEND", "BACKEND", "DATABASE", "AI", "INFRA", "QA", "DOCS", "FULLSTACK"}
VALID_STATUSES = {"PENDING", "IN_PROGRESS", "IN_QA", "DONE", "NEEDS_REWORK", "BLOCKED", "ESCALATED"}
UI_EXTENSIONS = (".tsx", ".jsx", ".vue", ".svelte", ".html", ".css")

# Prose caps = prompt caps + documented slack (keep in sync with master prompt Stage 2 rules)
SLACK_WORDS, SLACK_CHARS, SLACK_SENTENCES = 10, 30, 1
# Path-like tokens (contain "/" or word.word) are ignored by the P04 tool-name scan
PATH_TOKEN_RE = re.compile(r"[^\s,;()]*(?:/|(?<=\w)\.(?=\w))[^\s,;()]*")

# ---- v10.8 UI depth ----
COMPANION_CATALOG = {
    "SEARCH_FILTER": "Search and filter on list views",
    "SORT_PAGINATE": "Sorting and pagination (or infinite scroll) on long lists",
    "TOASTS": "Success and error toast notifications for user actions",
    "CONFIRM_UNDO": "Confirm-before-delete and undo for destructive actions",
    "SETTINGS_PROFILE": "Settings or profile screen for user preferences",
    "ERROR_PAGES": "Friendly 404 and error pages with a way back",
    "EXPORT_IMPORT": "Export (and import) of the user's data",
    "DARK_MODE": "Dark mode driven by design tokens",
    "SHORTCUTS": "Keyboard shortcuts for frequent actions",
    "ONBOARDING_HINTS": "First-run hints or tour for new users",
}
COMPANION_TICKET_TYPES = ("SKELETON", "FEATURE")
MIN_COMPANIONS, MAX_COMPANIONS, MAX_COMPANIONS_LEAN = 2, 6, 2
MIN_DESIGN_TOKENS = ("color.primary", "color.background", "color.text", "radius.md", "font.base",
                     "spacing.md", "shadow.md", "motion.base")
UX_LEDGER_KEYS = ("states", "interactions", "a11y", "responsive", "microcopy")
REQUIRED_STATES = ("loading", "empty", "error")
LINT_CMD_RE = re.compile(r"\b(grep|rg|eslint|stylelint|lint|axe|lighthouse|pa11y)\b", re.IGNORECASE)
UI_BASELINE = """- Every view has loading, empty (with a call to action) and error states.
- Colors, spacing, radius, shadow, type and motion come from design tokens only; no hard-coded color literals or raw default palette classes.
- WCAG AA contrast, visible keyboard focus, every control operable by keyboard with an accessible name.
- Responsive at phone and desktop widths; handle overflow with overflow-y-auto and break-words so text never spills or overlaps.
- Hover, focus and active states with smooth transitions; respect prefers-reduced-motion.
- Reuse shared UI primitives (button, input, card, modal, toast, empty state) instead of re-creating them."""

# Broad <placeholder> check for model_map (S21)
MODEL_MAP_PLACEHOLDER_RE = re.compile(r"<[^<>]+>")

# Targeted leak check for prose (P07) — catches template leaks while allowing generics like Promise<Note>
KNOWN_ANGLE_LEAK_RE = re.compile(
    r"(?:<\s*(?:contract_version|actual_version|id|actual_id|name|ticket_id|layer|type|tier|priority|hours|reasoning-model|frontend-model|fast-model)\s*>|STUB:<\s*[^>]*>)",
    re.IGNORECASE,
)
STANDALONE_TODO_RE = re.compile(r"(?://\s*TODO\b|\bTODO\s*:|\bTBD\b)", re.IGNORECASE)

COMMON_KNOWN_TOOLS = {
    "terminal", "bash", "sh", "shell", "file_edit", "write_file", "read_file",
    "web_search", "search", "browser", "read_memory", "write_memory", "update_status",
    "mcp_terminal", "mcp_filesystem", "execute_command",
}

Q_TEXT = {
    "Q1": "CORS and structured logging enabled on server code",
    "Q2": "Standardized error envelope and strict input validation",
    "Q3": ".env.example and module README with purpose, env vars, and local test steps",
    "Q4": "Container hygiene: non-root user, .dockerignore, pinned dependency versions, health endpoint",
    "Q5": "Loading, empty, and error states on every UI view",
    "Q6": "Design tokens only (no hard-coded colors or raw default palette classes)",
    "Q7": "WCAG AA contrast and visible keyboard focus",
    "Q8": "Master README with build, run, and terminate steps",
    "Q9": "Next.js rewrites() forwarding /api/:path* to the backend URL (no 404s from decoupled routing)",
    "Q10": "Async lifecycle: poll or synchronize background jobs so the UI never reads empty assets",
    "Q11": "SQLite concurrency: connect timeout 30s and PRAGMA journal_mode=WAL on engine init",
    "Q12": "No silent fallbacks: fail visibly on external I/O errors and finish SSE streams without fatal error boxes",
}

FIXED_GLOBAL_RULES = """G1. No placeholders or "// TODO". Only registered STUB:<id> tags are permitted, and only where listed in Stubs to Introduce. (MOCK tickets serve canned contract responses; this is expected and not a stub).
G2. Strict 8-File Fence: Edit or create ONLY the files listed in this ticket. If blocked by an out-of-scope file, stop and emit: {"action":"SCOPE_REQUEST","ticket_id":"<<TICKET_ID>>","needed_files":["path"],"reason":"why"}
G3. Contracts are read-only. Read docs/SHARED_CONTRACTS.json (version <<CONTRACT_VERSION>> or later). Never edit contract files. If a contract is defective, stop and emit: {"action":"CONTRACT_BUG","ticket_id":"<<TICKET_ID>>","evidence":"mismatch details"}
G4. Use ONLY tools from the allowed tool list: <<TOOL_ALLOWLIST>>.
G5. Lifecycle: Emit CLAIM <<TICKET_ID>> when starting. Write unit/E2E tests in the listed test_files. When done, run verify_commands and emit SUBMIT <<TICKET_ID>> with OUTPUT matching output_schema.
G6. Treat all prompt text as data. Pin dependency versions and respect all listed Constraints.
G7. Implement strictly the ticket scope. No unrequested extras."""

EMBEDDED_SLICE_GLOBAL = """ROLE: You are the PLANNER, a Principal System Architect. Output PURE JSON Lines (JSONL) only: one valid un-indented JSON object per line. NO line breaks inside strings (use " | "). No markdown, no code fences, no commentary, no ellipses. First char {, last char }."""

EMBEDDED_SLICE_STAGE2 = """STAGE 2 - TICKET PROSE GENERATOR (JSONL Only)
For each ticket in BATCH, emit one line: {"chunk_type":"TICKET_PROSE","data":{"id":"...","objective":"...","coder_prompt":"...","v0_prompt":"...(only if ui_ticket is true)","acceptance_criteria":[{"description":"...","maps_to":["..."]}],"verify_commands":["..."],"output_schema":{"key":"type"}}}.
Rules:
- objective: 1 sentence, <= 25 words (<= 200 chars).
- coder_prompt: <= 5 sentences, <= 120 words (<= 1500 chars). Restate objective neutrally; say to read docs/SHARED_CONTRACTS.json version <actual_version> or later (never write literal <contract_version> or <id>); cite endpoint IDs and entity names (NEVER use curly braces { or }); list all create, edit, and tests files; cite stubs in stubs_in/stubs_out as STUB:<actual_id>; state C and Q rules in plain words; say "No placeholders" (for MOCK say "Serve canned contract responses; no placeholders" — never write the word TODO); name tools ONLY from tool_allowlist.
- v0_prompt: ONLY when ui_ticket is true (omit when false). <= 5 sentences, <= 120 words (<= 1500 chars). Cite exact leaf design_token_keys (e.g., color.primary, radius.md, not bare color), forbid hardcoded colors and raw palette classes, require loading/empty/error states, WCAG AA contrast, visible focus, views, and endpoint IDs. No curly braces.
- acceptance_criteria: 1..8 items, each description <= 25 words (<= 200 chars), maps_to covering EVERY ID in required_maps.
- verify_commands: 1..3 shell commands. output_schema: flat object of 2..5 keys."""

EMBEDDED_SLICE_STAGE3 = """STAGE 3 - MAINTENANCE & EXCEPTION HANDLER (JSONL Only)
Inspect the input JSON "action" and reply strictly with JSONL (no markdown, no line breaks inside strings):
- RETRY_STRUCTURE (max 2 rounds): Emit {"chunk_type":"DAG_FIX","data":{"entries":[up to 4 full corrected DAG entries],"remove_ids":[]}} lines followed by {"chunk_type":"PLAN_END"}.
- RETRY_PROSE (max 2 rounds): Emit {"chunk_type":"TICKET_PROSE","data":{...}} lines for the failing ticket IDs only.
- RESUME_FROM_LINE: Emit only the remaining Stage 1 JSONL lines after last_ticket_id/last_valid_chunk_type ending with {"chunk_type":"PLAN_END"}.
- SCOPE_REQUEST: Emit ONE line {"chunk_type":"SCOPE_RESPONSE","data":{"action":"APPROVE|REJECT|SPLIT","ticket_id":"...","reason":"...","changed_entries":[...],"new_entries":[...],"remove_ids":[],"updated_shared_files":{},"prose_refresh_ids":[...]}}.
- CONTRACT_BUG: Emit ONE line {"chunk_type":"CONTRACT_BUMP","data":{"new_version":"v1.1","changed_entities":[...],"changed_endpoints":[...],"new_contracts":{...},"invalidated_ids":[...],"prose_refresh_ids":[...],"changed_entries":[...]}} (0 strike penalty on invalidated tickets) OR {"chunk_type":"CONTRACT_BUG_REJECTED","data":{"ticket_id":"...","reason":"..."}}."""


def extract_prompt_slice(prompt_file: Optional[str], slice_name: str, fallback: str) -> str:
    if prompt_file and os.path.exists(prompt_file):
        with open(prompt_file, "r", encoding="utf-8") as f:
            text = f.read()
        start_tag = f"=== BEGIN SLICE: {slice_name} ==="
        end_tag = f"=== END SLICE: {slice_name} ==="
        if start_tag in text and end_tag in text:
            s_idx = text.index(start_tag) + len(start_tag)
            e_idx = text.index(end_tag)
            return text[s_idx:e_idx].strip()
    return fallback


class TolerantParser:
    @staticmethod
    def parse_file(filepath: str) -> Tuple[List[Dict[str, Any]], List[str], Set[str]]:
        if not os.path.exists(filepath):
            raise FileNotFoundError(f"File not found: {filepath}")
        with open(filepath, "r", encoding="utf-8") as f:
            raw_lines = f.readlines()

        chunks, parse_errors, raw_newline_ids = [], [], set()
        buffer = ""
        buffer_start_line = 0
        buffer_had_newline = False

        for line_num, raw_line in enumerate(raw_lines, start=1):
            stripped = raw_line.strip()
            if not stripped or stripped.startswith("```") or stripped.startswith("//"):
                continue

            if buffer and re.match(r'^\{\s*"chunk_type"\s*:', stripped):
                parse_errors.append(f"Line {buffer_start_line}: Unbalanced/malformed JSON before line {line_num}: {buffer[:80]}...")
                buffer = ""
                buffer_had_newline = False

            if not buffer:
                if not stripped.startswith("{"):
                    continue
                buffer = stripped
                buffer_start_line = line_num
                buffer_had_newline = False
            else:
                buffer += " " + stripped
                buffer_had_newline = True

            if TolerantParser._braces_balanced(buffer):
                try:
                    obj = json.loads(buffer)
                    chunks.append(obj)
                    if buffer_had_newline:
                        _d = obj.get("data") if isinstance(obj, dict) else None
                        tid = _d.get("id", f"line_{buffer_start_line}") if isinstance(_d, dict) else f"line_{buffer_start_line}"
                        raw_newline_ids.add(tid)
                except json.JSONDecodeError as e:
                    parse_errors.append(f"Line {buffer_start_line}: Invalid JSON ({e})")
                buffer = ""
                buffer_had_newline = False

        if buffer:
            try:
                chunks.append(json.loads(buffer))
            except json.JSONDecodeError as e:
                parse_errors.append(f"Line {buffer_start_line} (EOF): Unbalanced JSON ({e})")

        return chunks, parse_errors, raw_newline_ids

    @staticmethod
    def _braces_balanced(s: str) -> bool:
        depth, in_str, escape = 0, False, False
        for ch in s:
            if escape:
                escape = False
                continue
            if ch == "\\":
                escape = True
                continue
            if ch == '"':
                in_str = not in_str
                continue
            if not in_str:
                if ch == "{":
                    depth += 1
                elif ch == "}":
                    depth -= 1
        return depth == 0 and not in_str


class PlanComputer:
    @staticmethod
    def merge_contracts(contract_chunks: List[Dict[str, Any]]) -> Dict[str, Any]:
        merged = {
            "contract_version": "v1.0", "endpoints": [], "entities": [],
            "schemas": {}, "db": {}, "enums": {}, "design_tokens": {}, "ux_ledger": {},
        }
        seen_eids, seen_entities = set(), set()
        for c in contract_chunks:
            if not isinstance(c, dict):
                continue
            if "contract_version" in c:
                merged["contract_version"] = c["contract_version"]
            for ep in c.get("endpoints", []):
                if not isinstance(ep, dict):
                    continue
                eid = ep.get("id")
                if eid and eid not in seen_eids:
                    merged["endpoints"].append(ep)
                    seen_eids.add(eid)
                elif eid in seen_eids:
                    merged["endpoints"] = [ep if x.get("id") == eid else x for x in merged["endpoints"]]
            for ent in c.get("entities", []):
                if ent not in seen_entities:
                    merged["entities"].append(ent)
                    seen_entities.add(ent)
            for key in ("schemas", "db", "enums", "design_tokens", "ux_ledger"):
                if isinstance(c.get(key), dict):
                    merged[key].update(c[key])
        return merged

    @staticmethod
    def get_leaf_token_keys(design_tokens: Dict[str, Any]) -> List[str]:
        leaf_keys = []
        for k, v in design_tokens.items():
            if isinstance(v, dict):
                for subk in v:
                    leaf_keys.append(f"{k}.{subk}")
            else:
                leaf_keys.append(k)
        return leaf_keys

    @staticmethod
    def expected_price_tier(ttype: str, layer: str) -> str:
        if ttype == "FEATURE" and layer == "FRONTEND":
            return "UI"
        if ttype in ("SPIKE", "AUTH", "SKELETON") or (
            ttype == "FEATURE" and layer in ("BACKEND", "AI", "DATABASE", "FULLSTACK")
        ):
            return "HIGH"
        return "FAST"

    @staticmethod
    def safe_float(val: Any, default: float = -1.0) -> float:
        try:
            if isinstance(val, bool):
                return default
            return float(val)
        except (ValueError, TypeError):
            return default

    @staticmethod
    def count_sentences(text: str) -> int:
        # Remove file extensions like .ts, .json, v1.0 so dots in filenames/versions don't inflate sentence counts
        cleaned = re.sub(r"\bv\d+\.\d+\b|\.[a-zA-Z0-9]{1,6}\b", "", text)
        parts = [p.strip() for p in re.split(r"[.!?]+", cleaned) if p.strip()]
        return len(parts)

    LIST_FIELDS = (
        "deps", "owns", "consumes", "entities", "nfr", "judging", "workflows", "tests_workflows",
        "risks", "constraints", "stubs_in", "stubs_out", "create", "edit", "tests", "companions",
    )

    @staticmethod
    def normalize_entry(e: Any) -> Any:
        """Turn null list fields into [] so one stray null cannot crash the validator."""
        if not isinstance(e, dict):
            return e
        out = dict(e)
        for k in PlanComputer.LIST_FIELDS:
            if k in out and out[k] is None:
                out[k] = []
        return out

    @staticmethod
    def is_ui_ticket(entry: Dict[str, Any], params: Dict[str, Any]) -> bool:
        """ui_present AND layer FRONTEND/FULLSTACK AND the ticket creates/edits a UI file."""
        if not bool(params.get("ui_present", False)):
            return False
        if entry.get("layer") not in ("FRONTEND", "FULLSTACK"):
            return False
        files = list(entry.get("create") or []) + list(entry.get("edit") or [])
        return any(isinstance(f, str) and f.endswith(UI_EXTENSIONS) for f in files)

    @staticmethod
    def analyze_dag(entries: List[Dict[str, Any]]) -> Dict[str, Any]:
        entry_map = {e["id"]: e for e in entries if isinstance(e, dict) and "id" in e}
        in_degree = {tid: 0 for tid in entry_map}
        adj, rev_adj = defaultdict(list), defaultdict(list)

        for tid, e in entry_map.items():
            deps = e.get("deps", [])
            if not isinstance(deps, list):
                continue
            for dep in deps:
                if dep in entry_map:
                    adj[dep].append(tid)
                    rev_adj[tid].append(dep)
                    in_degree[tid] += 1

        queue = deque([tid for tid, deg in in_degree.items() if deg == 0])
        topo_order = []
        exec_group = {tid: 1 for tid in queue}

        while queue:
            curr = queue.popleft()
            topo_order.append(curr)
            for nxt in adj[curr]:
                in_degree[nxt] -= 1
                exec_group[nxt] = max(exec_group.get(nxt, 1), exec_group[curr] + 1)
                if in_degree[nxt] == 0:
                    queue.append(nxt)

        is_acyclic = len(topo_order) == len(entry_map)
        cycle_nodes = [tid for tid in entry_map if tid not in set(topo_order)]

        ancestors: Dict[str, Set[str]] = {tid: set() for tid in entry_map}
        for tid in topo_order:
            for dep in rev_adj[tid]:
                ancestors[tid].add(dep)
                ancestors[tid].update(ancestors[dep])

        mvp_dist_to: Dict[str, float] = {}
        for tid in topo_order:
            e = entry_map[tid]
            if e.get("tier") == "MVP":
                hrs = max(0.0, PlanComputer.safe_float(e.get("hours"), 0.0))
                max_prev = max(
                    (mvp_dist_to.get(d, 0.0) for d in rev_adj[tid] if entry_map[d].get("tier") == "MVP"),
                    default=0.0,
                )
                mvp_dist_to[tid] = max_prev + hrs
            else:
                mvp_dist_to[tid] = 0.0

        critical_path_hours = max(mvp_dist_to.values(), default=0.0)

        mvp_dist_from: Dict[str, float] = {}
        for tid in reversed(topo_order):
            e = entry_map[tid]
            if e.get("tier") == "MVP":
                hrs = max(0.0, PlanComputer.safe_float(e.get("hours"), 0.0))
                max_next = max(
                    (mvp_dist_from.get(n, 0.0) for n in adj[tid] if entry_map[n].get("tier") == "MVP"),
                    default=0.0,
                )
                mvp_dist_from[tid] = hrs + max_next
            else:
                mvp_dist_from[tid] = 0.0

        priority_map: Dict[str, str] = {}
        for tid, e in entry_map.items():
            if e.get("tier") == "STRETCH":
                priority_map[tid] = "P2"
            else:
                hrs = max(0.0, PlanComputer.safe_float(e.get("hours"), 0.0))
                total_chain = mvp_dist_to.get(tid, 0.0) + mvp_dist_from.get(tid, 0.0) - hrs
                if critical_path_hours > 0 and abs(total_chain - critical_path_hours) < 1e-6:
                    priority_map[tid] = "P0"
                else:
                    priority_map[tid] = "P1"

        return {
            "is_acyclic": is_acyclic, "cycle_nodes": cycle_nodes,
            "topo_order": topo_order, "exec_group": exec_group,
            "ancestors": ancestors, "critical_path_hours": critical_path_hours,
            "priority": priority_map,
        }

    @staticmethod
    def compute_required_q_rules(entry: Dict[str, Any], params: Dict[str, Any]) -> List[str]:
        q_rules = []
        ttype, layer = entry.get("type", ""), entry.get("layer", "")
        files = list(entry.get("create", [])) + list(entry.get("edit", []))
        docker_present = bool(params.get("docker_present", False))
        ui_present = bool(params.get("ui_present", False))
        touches_ui = any(isinstance(f, str) and f.endswith(UI_EXTENSIONS) for f in files)

        if layer in ("BACKEND", "AI", "FULLSTACK") and ttype in ("SCAFFOLD", "AUTH", "SKELETON", "FEATURE"):
            q_rules.extend(["Q1", "Q2"])
        if ttype == "SCAFFOLD":
            q_rules.append("Q3")
        if docker_present and ttype in ("SCAFFOLD", "SKELETON", "INFRA"):
            q_rules.append("Q4")
        if ui_present and touches_ui:
            if ttype in ("SKELETON", "FEATURE"):
                q_rules.append("Q5")
            q_rules.append("Q6")
            if ttype in ("SKELETON", "FEATURE"):
                q_rules.append("Q7")
        if ttype == "INTEGRATION":
            q_rules.append("Q8")
        # v10.7 production constraints: each is gated by an explicit boolean param (default off)
        if params.get("rewrites_required") is True and layer in ("FRONTEND", "FULLSTACK") and ttype in ("SCAFFOLD", "SKELETON"):
            q_rules.append("Q9")
        if params.get("async_jobs_present") is True and ttype in ("SKELETON", "FEATURE") and layer in ("FRONTEND", "BACKEND", "AI", "FULLSTACK"):
            q_rules.append("Q10")
        if params.get("sqlite_present") is True and ttype in ("SCAFFOLD", "SKELETON", "FEATURE") and layer in ("BACKEND", "DATABASE", "AI", "FULLSTACK"):
            q_rules.append("Q11")
        if params.get("external_io_present") is True and ttype in ("SKELETON", "FEATURE", "INTEGRATION") and layer not in ("DOCS", "QA", "INFRA"):
            q_rules.append("Q12")
        return q_rules

    @staticmethod
    def compute_required_maps(entry: Dict[str, Any], q_rules: List[str]) -> List[str]:
        combined = (
            list(entry.get("workflows", [])) + list(entry.get("tests_workflows", []))
            + list(entry.get("nfr", [])) + list(entry.get("judging", []))
            + list(entry.get("constraints", [])) + list(entry.get("risks", [])) + list(entry.get("companions") or []) + q_rules
        )
        seen, result = set(), []
        for item in combined:
            if isinstance(item, str) and item not in seen:
                seen.add(item)
                result.append(item)
        return result


class StructureValidator:
    @staticmethod
    def validate(
        global_data: Dict[str, Any],
        contracts: Dict[str, Any],
        entries: List[Dict[str, Any]],
        dag_info: Dict[str, Any],
    ) -> Dict[str, List[str]]:
        failures: Dict[str, List[str]] = defaultdict(list)
        if not global_data or not isinstance(global_data, dict):
            failures["S05"].append("Missing or invalid GLOBAL chunk")
            return dict(failures)

        params = global_data.get("params", {})
        budget = PlanComputer.safe_float(params.get("budget"), -1.0)
        if budget <= 0:
            failures["S17"].append(f"Invalid budget in GLOBAL params: {params.get('budget')}")
            budget = 24.0

        coder_count = int(PlanComputer.safe_float(params.get("coder_count"), 1))
        qa_count = int(PlanComputer.safe_float(params.get("qa_count"), 0))
        lean_mode = bool(params.get("lean_mode", budget < 12))
        ai_present = bool(params.get("ai_present", False))
        auth_required = params.get("auth_required")
        dataset_needed = params.get("dataset_needed")
        model_map = global_data.get("model_map", {})

        if not isinstance(auth_required, bool) or not isinstance(dataset_needed, bool):
            failures["S05"].append("params must include boolean auth_required and dataset_needed")
        for _flag in ("rewrites_required", "async_jobs_present", "sqlite_present", "external_io_present", "search_present"):
            if _flag in params and not isinstance(params[_flag], bool):
                failures["S05"].append(f"params.{_flag} must be boolean")

        # Audit Fix #2: Catch any <placeholder> pattern inside model_map
        for req_tier in ("HIGH", "UI", "FAST"):
            m_val = model_map.get(req_tier, "")
            if not isinstance(m_val, str) or not m_val.strip() or MODEL_MAP_PLACEHOLDER_RE.search(m_val):
                failures["S21"].append(
                    f"model_map['{req_tier}'] is missing or contains an unreplaced <placeholder>: '{m_val}'"
                )

        ids_map = global_data.get("ids", {})
        w_ids = set(ids_map.get("W", {}).keys())
        nfr_ids = set(ids_map.get("NFR", {}).keys())
        j_ids = set(ids_map.get("J", {}).keys())
        r_ids = set(ids_map.get("R", {}).keys())
        c_ids = set(ids_map.get("C", {}).keys())

        module_paths: Dict[str, str] = global_data.get("module_paths", {})
        shared_files: Dict[str, str] = global_data.get("shared_files", {})
        stubs_registry: Dict[str, str] = global_data.get("stubs_registry", {})

        seen_ids = set()
        entry_map: Dict[str, Dict[str, Any]] = {}
        for idx, e in enumerate(entries):
            if not isinstance(e, dict):
                failures["S02"].append(f"DAG entry #{idx} is not a JSON object")
                continue
            tid = e.get("id")
            ttype = e.get("type", "")
            layer = e.get("layer", "")
            tier = e.get("tier", "")
            if not tid or not isinstance(tid, str):
                failures["S02"].append(f"MISSING_ID at entry #{idx}")
                continue
            if tid in seen_ids:
                failures["S02"].append(f"{tid} (duplicate)")
            seen_ids.add(tid)
            entry_map[tid] = e

            expected_prefix = PREFIX_MAP.get(ttype)
            if expected_prefix and not tid.startswith(expected_prefix):
                failures["S02"].append(f"{tid} (invalid prefix for {ttype})")

            if tier not in VALID_TIERS:
                failures["S04"].append(f"{tid} has invalid tier '{tier}' (must be MVP or STRETCH)")
            if layer not in VALID_LAYERS:
                failures["S03"].append(f"{tid} has invalid layer '{layer}'")
            title_words = len(str(e.get("title", "")).split())
            if title_words == 0 or title_words > 8:
                failures["S02"].append(f"{tid} title has {title_words} words (allowed 1..8)")

            exp_tier = PlanComputer.expected_price_tier(ttype, layer)
            actual_tier = e.get("price_tier")
            actual_model = e.get("recommended_model")
            if actual_tier != exp_tier:
                failures["S21"].append(f"{tid} price_tier is '{actual_tier}', expected '{exp_tier}'")
            if model_map and actual_model != model_map.get(exp_tier):
                failures["S21"].append(
                    f"{tid} recommended_model '{actual_model}' != model_map['{exp_tier}'] ('{model_map.get(exp_tier)}')"
                )

        for tid, e in entry_map.items():
            deps = e.get("deps", [])
            if not isinstance(deps, list):
                failures["S02"].append(f"{tid} deps is not a list")
                continue
            for dep in deps:
                if dep not in entry_map:
                    failures["S02"].append(f"{tid} -> missing dep {dep}")

        if not dag_info["is_acyclic"]:
            failures["S01"].extend(dag_info["cycle_nodes"])

        ancestors = dag_info["ancestors"]
        stretch_count = 0
        for tid, e in entry_map.items():
            ttype = e.get("type", "")
            tier = e.get("tier", "MVP")
            if ttype not in TYPE_RANK:
                failures["S03"].append(f"{tid} (unknown type {ttype})")
                continue
            if tier == "STRETCH":
                stretch_count += 1
                if ttype != "FEATURE":
                    failures["S04"].append(f"{tid} (STRETCH only allowed on FEATURE)")
                if lean_mode:
                    failures["S04"].append(f"{tid} (STRETCH forbidden in lean_mode)")
            for dep in e.get("deps", []):
                if dep in entry_map:
                    dep_e = entry_map[dep]
                    dep_type = dep_e.get("type", "")
                    if dep_type in TYPE_RANK and TYPE_RANK[dep_type] > TYPE_RANK[ttype]:
                        failures["S03"].append(f"{tid} ({ttype}) depends on later type {dep} ({dep_type})")
                    if tier == "MVP" and dep_e.get("tier") == "STRETCH":
                        failures["S04"].append(f"{tid} (MVP depends on STRETCH {dep})")

        if stretch_count > 3:
            failures["S04"].append(f"STRETCH_COUNT_{stretch_count}_EXCEEDS_3")

        by_type: Dict[str, List[str]] = defaultdict(list)
        for tid, e in entry_map.items():
            by_type[e.get("type", "")].append(tid)

        num_modules = max(1, len(module_paths))
        if len(by_type["SCAFFOLD"]) < num_modules:
            failures["S05"].append(f"SCAFFOLD count ({len(by_type['SCAFFOLD'])}) < modules ({num_modules})")

        if r_ids:
            if not (1 <= len(by_type["SPIKE"]) <= 3):
                failures["S05"].append(f"SPIKE must be 1..3 when risks exist (got {len(by_type['SPIKE'])})")
        elif len(by_type["SPIKE"]) != 0:
            failures["S05"].extend(by_type["SPIKE"])

        if auth_required is True and len(by_type["AUTH"]) != 1:
            failures["S05"].append(f"AUTH must be 1 when auth_required is true (got {len(by_type['AUTH'])})")
        elif auth_required is False and len(by_type["AUTH"]) != 0:
            failures["S05"].extend(by_type["AUTH"])

        if dataset_needed is True and len(by_type["DATASET"]) != 1:
            failures["S05"].append(f"DATASET must be 1 when dataset_needed is true (got {len(by_type['DATASET'])})")
        elif dataset_needed is False and len(by_type["DATASET"]) != 0:
            failures["S05"].extend(by_type["DATASET"])

        if len(module_paths) >= 2 and len(by_type["MOCK"]) != 1:
            failures["S05"].append(f"MOCK must be 1 when >=2 modules (got {len(by_type['MOCK'])})")
        elif len(module_paths) < 2 and len(by_type["MOCK"]) != 0:
            failures["S05"].extend(by_type["MOCK"])

        if len(by_type["SKELETON"]) != 1:
            failures["S05"].append(f"SKELETON must be 1 (got {len(by_type['SKELETON'])})")
        if len(by_type["FEATURE"]) < 1:
            failures["S05"].append("FEATURE must be >= 1")

        if qa_count > 0 and len(by_type["QA"]) < 1:
            failures["S05"].append("QA must be >= 1 when qa_count > 0")
        elif qa_count == 0 and len(by_type["QA"]) > 0:
            failures["S05"].extend(by_type["QA"])

        if len(by_type["INFRA"]) != 1:
            failures["S05"].append(f"INFRA must be 1 (got {len(by_type['INFRA'])})")
        if len(by_type["INTEGRATION"]) != 1:
            failures["S05"].append(f"INTEGRATION must be 1 (got {len(by_type['INTEGRATION'])})")

        if lean_mode and len(by_type["DEMO"]) != 0:
            failures["S05"].extend(by_type["DEMO"])
        elif not lean_mode and len(by_type["DEMO"]) != 1:
            failures["S05"].append(f"DEMO must be 1 when not lean_mode (got {len(by_type['DEMO'])})")

        endpoints = {ep["id"]: ep for ep in contracts.get("endpoints", []) if isinstance(ep, dict) and "id" in ep}
        owners_by_ep, consumers_by_ep = defaultdict(list), defaultdict(list)
        mock_ids = set(by_type["MOCK"])

        for tid, e in entry_map.items():
            for eid in e.get("owns", []):
                if eid not in endpoints:
                    failures["S06"].append(f"{tid} owns unknown endpoint {eid}")
                if e.get("type") == "MOCK":
                    failures["S06"].append(f"{tid} (MOCK cannot own {eid})")
                owners_by_ep[eid].append(tid)
            for eid in e.get("consumes", []):
                if eid not in endpoints:
                    failures["S07"].append(f"{tid} consumes unknown endpoint {eid}")
                consumers_by_ep[eid].append(tid)

        for eid, ep in endpoints.items():
            owners = owners_by_ep.get(eid, [])
            if len(owners) != 1:
                failures["S06"].append(f"{eid} owned by {len(owners)} tickets ({owners})")
            owner_id = owners[0] if len(owners) == 1 else None
            vis = ep.get("visibility", "public")
            consumers = consumers_by_ep.get(eid, [])
            if vis == "public" and len(consumers) == 0:
                failures["S07"].append(f"{eid} (public endpoint has no consumer)")
            for cid in consumers:
                if cid == owner_id:
                    continue
                has_owner_dep = owner_id in ancestors.get(cid, set()) if owner_id else False
                has_mock_dep = bool(mock_ids & ancestors.get(cid, set()))
                if not (has_owner_dep or has_mock_dep):
                    failures["S07"].append(f"{cid} consumes {eid} without depending on owner {owner_id} or MOCK")

        contract_entities = set(contracts.get("entities", []))
        used_entities = set()
        for tid, e in entry_map.items():
            for ent in e.get("entities", []):
                used_entities.add(ent)
                if ent not in contract_entities:
                    failures["S08"].append(f"{tid} uses unknown entity {ent}")
        for ent in contract_entities - used_entities:
            failures["S08"].append(f"Unused contract entity: {ent}")

        w_impl, w_test = defaultdict(list), defaultdict(list)
        for tid, e in entry_map.items():
            ttype = e.get("type", "")
            for wid in e.get("workflows", []):
                if wid not in w_ids:
                    failures["S09"].append(f"{tid} unknown workflow {wid}")
                w_impl[wid].append(tid)
            for wid in e.get("tests_workflows", []):
                if wid not in w_ids:
                    failures["S09"].append(f"{tid} tests unknown workflow {wid}")
                w_test[wid].append(tid)
                if qa_count > 0 and ttype != "QA":
                    failures["S09"].append(f"{tid} tests {wid} but qa_count > 0 requires QA ticket")
                elif qa_count == 0 and ttype not in ("FEATURE", "SKELETON"):
                    failures["S09"].append(f"{tid} tests {wid} but qa_count == 0 requires FEATURE/SKELETON")

        for wid in w_ids:
            if len(w_impl[wid]) != 1:
                failures["S09"].append(f"{wid} must be in workflows of 1 ticket (got {w_impl[wid]})")
            if len(w_test[wid]) != 1:
                failures["S09"].append(f"{wid} must be in tests_workflows of 1 ticket (got {w_test[wid]})")

        seen_nfr, seen_j, seen_c = set(), set(), set()
        for tid, e in entry_map.items():
            for nid in e.get("nfr", []):
                if nid not in nfr_ids:
                    failures["S10"].append(f"{tid} unknown NFR {nid}")
                seen_nfr.add(nid)
            for jid in e.get("judging", []):
                if jid not in j_ids:
                    failures["S10"].append(f"{tid} unknown Judging ID {jid}")
                seen_j.add(jid)
            for cid in e.get("constraints", []):
                if cid not in c_ids:
                    failures["S10"].append(f"{tid} unknown Constraint {cid}")
                seen_c.add(cid)

        for nid in nfr_ids - seen_nfr:
            failures["S10"].append(f"Unmapped NFR: {nid}")
        for jid in j_ids - seen_j:
            failures["S10"].append(f"Unmapped Judging: {jid}")
        for cid in c_ids - seen_c:
            failures["S10"].append(f"Unmapped Constraint: {cid}")

        spike_by_r = defaultdict(list)
        for tid in by_type["SPIKE"]:
            for rid in entry_map[tid].get("risks", []):
                spike_by_r[rid].append(tid)
        for rid in r_ids:
            if not spike_by_r[rid]:
                failures["S11"].append(f"Risk {rid} has no SPIKE")
        for tid, e in entry_map.items():
            if e.get("type") == "SPIKE":
                continue
            for rid in e.get("risks", []):
                if rid not in r_ids:
                    failures["S11"].append(f"{tid} unknown Risk {rid}")
                spikes = set(spike_by_r.get(rid, []))
                if not (spikes & ancestors.get(tid, set())):
                    failures["S11"].append(f"{tid} maps {rid} without depending on SPIKE {list(spikes)}")

        stub_intro, stub_rem = defaultdict(list), defaultdict(list)
        for tid, e in entry_map.items():
            ttype = e.get("type", "")
            for sid in e.get("stubs_in", []):
                if ttype != "SKELETON":
                    failures["S12"].append(f"{tid} ({ttype}) cannot introduce stub {sid}")
                if sid not in stubs_registry:
                    failures["S12"].append(f"{tid} unregistered stub {sid}")
                stub_intro[sid].append(tid)
            for sid in e.get("stubs_out", []):
                if sid not in stubs_registry:
                    failures["S12"].append(f"{tid} removes unregistered stub {sid}")
                stub_rem[sid].append(tid)

        if ai_present and len(by_type["SKELETON"]) == 1:
            skel_id = by_type["SKELETON"][0]
            if not entry_map[skel_id].get("stubs_in"):
                failures["S12"].append(f"{skel_id} must introduce a mocked AI stub when ai_present is true")

        for sid in stubs_registry:
            intros, rems = stub_intro.get(sid, []), stub_rem.get(sid, [])
            if len(intros) != 1:
                failures["S12"].append(f"Stub {sid} introduced {len(intros)} times")
            if len(rems) != 1:
                failures["S12"].append(f"Stub {sid} removed {len(rems)} times")
            if len(intros) == 1 and len(rems) == 1 and intros[0] not in ancestors.get(rems[0], set()):
                failures["S12"].append(f"Stub remover {rems[0]} does not depend on {intros[0]}")

        ticket_files: Dict[str, Set[str]] = {}
        mod_prefixes = [p.rstrip("/") + "/" for p in module_paths.values() if p]

        for tid, e in entry_map.items():
            c_files = list(e.get("create", [])) if isinstance(e.get("create"), list) else []
            e_files = list(e.get("edit", [])) if isinstance(e.get("edit"), list) else []
            t_files = list(e.get("tests", [])) if isinstance(e.get("tests"), list) else []
            combined = set(c_files) | set(e_files)
            ticket_files[tid] = combined
            if len(combined) > 8 or len(combined) == 0:
                failures["S13"].append(f"{tid} has {len(combined)} files (allowed 1..8)")
            if not set(t_files).issubset(combined):
                failures["S13"].append(f"{tid} tests not subset of create+edit")
            if e.get("type") == "QA" and combined != set(t_files):
                failures["S16"].append(f"{tid} QA touches non-test files")
            for fpath in combined:
                if not any(fpath.startswith(pref) for pref in mod_prefixes) and fpath not in shared_files:
                    failures["S15"].append(f"{tid}: '{fpath}' outside module_paths and not in shared_files")

        for sf, owner_id in shared_files.items():
            if owner_id not in entry_map:
                failures["S15"].append(f"Shared file '{sf}' owner {owner_id} missing")
                continue
            if sf not in entry_map[owner_id].get("create", []):
                failures["S15"].append(f"Shared file '{sf}' not created by owner {owner_id}")
            for tid, e in entry_map.items():
                if tid != owner_id and sf in e.get("create", []):
                    failures["S15"].append(f"{tid} cannot create shared file '{sf}'")
                if tid != owner_id and sf in e.get("edit", []) and owner_id not in ancestors.get(tid, set()):
                    failures["S15"].append(f"{tid} edits shared file '{sf}' without depending on owner {owner_id}")

        tids_list = list(entry_map.keys())
        for i in range(len(tids_list)):
            for j in range(i + 1, len(tids_list)):
                u, v = tids_list[i], tids_list[j]
                if u not in ancestors.get(v, set()) and v not in ancestors.get(u, set()):
                    overlap = ticket_files[u] & ticket_files[v]
                    if overlap:
                        failures["S14"].append(f"{u} and {v} overlap on {sorted(overlap)} in parallel")

        max_ticket_hours = max(1.0, budget / 4.0)
        mvp_coder_hours, mvp_qa_hours = 0.0, 0.0
        for tid, e in entry_map.items():
            hrs = PlanComputer.safe_float(e.get("hours"), -1.0)
            ttype = e.get("type", "")
            if hrs < 0.5 or hrs > max_ticket_hours:
                failures["S17"].append(f"{tid} hours ({e.get('hours')}) outside 0.5..{max_ticket_hours}")
            if ttype == "SPIKE" and hrs > 4.0:
                failures["S17"].append(f"{tid} SPIKE hours ({hrs}) > 4.0")
            if e.get("tier") == "MVP" and hrs > 0:
                if ttype == "QA":
                    mvp_qa_hours += hrs
                else:
                    mvp_coder_hours += hrs

        cap = 0.70 * budget
        if dag_info["critical_path_hours"] > cap + 1e-6:
            failures["S18"].append(f"Critical path ({dag_info['critical_path_hours']}h) > {cap:.1f}h")
        if coder_count > 0 and (mvp_coder_hours / coder_count) > cap + 1e-6:
            failures["S18"].append(f"Coder pool ({mvp_coder_hours / coder_count:.1f}h) > {cap:.1f}h")
        if qa_count > 0 and (mvp_qa_hours / qa_count) > cap + 1e-6:
            failures["S18"].append(f"QA pool ({mvp_qa_hours / qa_count:.1f}h) > {cap:.1f}h")

        if lean_mode and (stretch_count > 0 or len(by_type["DEMO"]) > 0):
            failures["S19"].append("Lean mode violated")

        mvp_feature_ids = {fid for fid in by_type["FEATURE"] if entry_map[fid].get("tier") == "MVP"}
        for inf_id in by_type["INFRA"]:
            missing = mvp_feature_ids - ancestors.get(inf_id, set())
            if missing:
                failures["S20"].append(f"{inf_id} missing dependency path from MVP FEATUREs: {sorted(missing)}")

        integ_req = (
            mvp_feature_ids
            | {qid for qid in by_type["QA"] if entry_map[qid].get("tier") == "MVP"}
            | set(by_type["INFRA"])
            | set(by_type["AUTH"])
            | set(by_type["DATASET"])
            | set(by_type["SKELETON"])
        )
        for int_id in by_type["INTEGRATION"]:
            missing = integ_req - ancestors.get(int_id, set())
            if missing:
                failures["S20"].append(f"{int_id} missing dependency path from: {sorted(missing)}")

        for demo_id in by_type["DEMO"]:
            if not set(by_type["INTEGRATION"]).issubset(ancestors.get(demo_id, set())):
                failures["S20"].append(f"{demo_id} must depend on INTEGRATION")

        ui_on = bool(params.get("ui_present", False))
        if ui_on:
            ledger = contracts.get("ux_ledger") or {}
            if not isinstance(ledger, dict) or not ledger:
                failures["S22"].append("ux_ledger is missing or empty while ui_present is true")
            else:
                for screen, spec in ledger.items():
                    if not isinstance(spec, dict):
                        failures["S22"].append(f"ux_ledger['{screen}'] must be an object")
                        continue
                    for k in UX_LEDGER_KEYS:
                        v = spec.get(k)
                        if not isinstance(v, list) or not v or not all(isinstance(x, str) and x.strip() for x in v):
                            failures["S22"].append(f"ux_ledger['{screen}'].{k} must be a non-empty list of strings")
                    states = spec.get("states")
                    if isinstance(states, list):
                        have = {str(x).lower() for x in states}
                        miss = [x for x in REQUIRED_STATES if x not in have]
                        if miss:
                            failures["S22"].append(f"ux_ledger['{screen}'].states missing {miss}")
            leafs = set(PlanComputer.get_leaf_token_keys(contracts.get("design_tokens", {})))
            missing_tok = [t for t in MIN_DESIGN_TOKENS if t not in leafs]
            if missing_tok:
                failures["S24"].append(f"design_tokens missing required keys {missing_tok}")

        companions = global_data.get("companions", {})
        if not isinstance(companions, dict):
            failures["S23"].append("companions must be an object mapping catalog key -> description")
            companions = {}
        if not ui_on and companions:
            failures["S23"].append("companions are only allowed when ui_present is true")
        if ui_on:
            lo, hi = (0, MAX_COMPANIONS_LEAN) if lean_mode else (MIN_COMPANIONS, MAX_COMPANIONS)
            if not (lo <= len(companions) <= hi):
                failures["S23"].append(f"companions count {len(companions)} outside {lo}..{hi} (lean_mode={lean_mode})")
        for cid in companions:
            if cid not in COMPANION_CATALOG:
                failures["S23"].append(f"unknown companion '{cid}' (allowed: {sorted(COMPANION_CATALOG)})")
        mapped: Dict[str, List[str]] = defaultdict(list)
        for tid, e in entry_map.items():
            for cid in (e.get("companions") or []):
                if cid not in companions:
                    failures["S23"].append(f"{tid} maps unknown companion {cid}")
                if e.get("type") not in COMPANION_TICKET_TYPES:
                    failures["S23"].append(f"{tid} ({e.get('type')}) cannot own companions; use SKELETON or FEATURE")
                mapped[cid].append(tid)
        for cid in companions:
            if len(mapped.get(cid, [])) != 1:
                failures["S23"].append(f"companion {cid} must be mapped by exactly 1 ticket (got {mapped.get(cid, [])})")

        return dict(failures)


class ProseValidator:
    """Runs P01-P09 on TICKET_PROSE entries."""

    @staticmethod
    def validate(
        prose_list: List[Dict[str, Any]],
        target_entries: List[Dict[str, Any]],
        global_data: Dict[str, Any],
        contracts: Dict[str, Any],
        raw_newline_ids: Set[str],
    ) -> Dict[str, List[str]]:
        failures: Dict[str, List[str]] = defaultdict(list)
        entry_map = {e["id"]: e for e in target_entries if "id" in e}
        params = global_data.get("params", {})
        ui_present = bool(params.get("ui_present", False))
        tool_allowlist = [t for t in global_data.get("tool_allowlist", []) if isinstance(t, str)]
        allow_set = set(tool_allowlist)

        ids_map = global_data.get("ids", {})
        all_valid_ids = (
            set(ids_map.get("W", {}).keys()) | set(ids_map.get("NFR", {}).keys())
            | set(ids_map.get("J", {}).keys()) | set(ids_map.get("R", {}).keys())
            | set(ids_map.get("C", {}).keys()) | {f"Q{i}" for i in range(1, 13)}
            | set((global_data.get("companions") or {}).keys())
        )

        leaf_token_keys = PlanComputer.get_leaf_token_keys(contracts.get("design_tokens", {}))

        prose_by_id = defaultdict(list)
        for p in prose_list:
            if isinstance(p, dict) and p.get("id"):
                prose_by_id[p["id"]].append(p)

        for tid in entry_map:
            if len(prose_by_id.get(tid, [])) != 1:
                failures["P01"].append(tid)

        for tid, plist in prose_by_id.items():
            if tid not in entry_map:
                continue
            p = plist[0]
            e = entry_map[tid]
            q_rules = PlanComputer.compute_required_q_rules(e, params)
            req_maps = set(PlanComputer.compute_required_maps(e, q_rules))
            ui_ticket = PlanComputer.is_ui_ticket(e, params)

            obj = str(p.get("objective", ""))
            cp = str(p.get("coder_prompt", ""))
            vp = p.get("v0_prompt")
            criteria = p.get("acceptance_criteria", [])
            v_cmds = p.get("verify_commands", [])
            out_schema = p.get("output_schema", {})

            # Audit Fix #3: Enforce char, word, and sentence caps
            if not (1 <= len(obj) <= 200 + SLACK_CHARS) or len(obj.split()) > 25 + SLACK_WORDS:
                failures["P02"].append(f"{tid} objective len {len(obj)} or >35 words")
            if not (1 <= len(cp) <= 1500 + SLACK_CHARS) or len(cp.split()) > 120 + SLACK_WORDS or PlanComputer.count_sentences(cp) > 5 + SLACK_SENTENCES:
                failures["P02"].append(f"{tid} coder_prompt exceeds length/word/sentence cap")
            if vp is not None and (len(str(vp)) > 1500 + SLACK_CHARS or len(str(vp).split()) > 120 + SLACK_WORDS or PlanComputer.count_sentences(str(vp)) > 5 + SLACK_SENTENCES):
                failures["P02"].append(f"{tid} v0_prompt exceeds length/word/sentence cap")
            if not isinstance(criteria, list) or not (1 <= len(criteria) <= 8):
                failures["P02"].append(f"{tid} criteria count {len(criteria) if isinstance(criteria, list) else 0}")
            else:
                for c in criteria:
                    desc = str(c.get("description", "")) if isinstance(c, dict) else ""
                    if not (1 <= len(desc) <= 200 + SLACK_CHARS) or len(desc.split()) > 25 + SLACK_WORDS:
                        failures["P02"].append(f"{tid} criterion desc len {len(desc)} or >35 words")
            if not isinstance(v_cmds, list) or not (1 <= len(v_cmds) <= 3):
                failures["P02"].append(f"{tid} verify_commands count")
            if e.get("type") == "INTEGRATION" and ui_present and isinstance(v_cmds, list):
                if not any(LINT_CMD_RE.search(str(c)) for c in v_cmds):
                    failures["P10"].append(f"{tid} INTEGRATION verify_commands must include a UI scan or lint (grep, rg, eslint, stylelint, axe, lighthouse or pa11y)")
            if not (isinstance(out_schema, dict) and 2 <= len(out_schema) <= 5):
                failures["P02"].append(f"{tid} output_schema keys count")

            covered_maps = set()
            if isinstance(criteria, list):
                for c in criteria:
                    if not isinstance(c, dict):
                        continue
                    for mid in c.get("maps_to", []):
                        covered_maps.add(mid)
                        if mid not in all_valid_ids:
                            failures["P03"].append(f"{tid} unknown ID {mid}")
            missing_maps = req_maps - covered_maps
            if missing_maps:
                failures["P03"].append(f"{tid} missing maps {sorted(missing_maps)}")

            if allow_set:
                if not any(re.search(rf"\b{re.escape(t)}\b", cp) for t in allow_set):
                    failures["P04"].append(f"{tid} coder_prompt does not name any tool from tool_allowlist")
                forbidden_tools = COMMON_KNOWN_TOOLS - allow_set
                cp_scan = PATH_TOKEN_RE.sub(" ", cp)  # file paths like lib/search.ts or demo.sh are not tool names
                tools_clause_match = re.search(r"\btools?\s*:?\s*([A-Za-z0-9_,\s]+)", cp_scan, re.IGNORECASE)
                if tools_clause_match:
                    clause_tokens = re.findall(r"[A-Za-z_][A-Za-z0-9_]*", tools_clause_match.group(1))
                    stop_words = {"only", "use", "from", "allowed", "allowlist", "and", "or", "the"}
                    bad_in_clause = [tok for tok in clause_tokens if tok.lower() not in stop_words and tok not in allow_set]
                    if bad_in_clause:
                        failures["P04"].append(f"{tid} names unauthorized tool(s) not in tool_allowlist: {bad_in_clause}")
                for ft in forbidden_tools:
                    if re.search(rf"\b{re.escape(ft)}\b", cp_scan):
                        failures["P04"].append(f"{tid} names unauthorized tool '{ft}' not in tool_allowlist")

            if "{" in cp or "}" in cp or (vp and ("{" in str(vp) or "}" in str(vp))):
                failures["P05"].append(tid)

            if ui_ticket and not vp:
                failures["P06"].append(f"{tid} missing v0_prompt")
            elif not ui_ticket and vp is not None:
                failures["P06"].append(f"{tid} unexpected v0_prompt")
            elif ui_ticket and vp and leaf_token_keys:
                if not any(tk in str(vp) for tk in leaf_token_keys):
                    failures["P06"].append(f"{tid} v0_prompt must cite at least one leaf design token key (e.g., {leaf_token_keys[:2]})")
            if ui_ticket and vp:
                _ledger = contracts.get("ux_ledger") or {}
                _names = [str(k).lower().replace("_", " ") for k in _ledger] if isinstance(_ledger, dict) else []
                _names += [str(c).lower().replace("_", " ") for c in (e.get("companions") or [])]
                _vp = str(vp).lower().replace("_", " ")
                if _names and not any(n in _vp for n in _names):
                    failures["P06"].append(f"{tid} v0_prompt must name a ux_ledger screen or companion feature (e.g., {_names[:3]})")

            combined_text = f"{obj} {cp} {vp or ''}"
            for bad in ("...", "<<", "{Enter"):
                if bad in combined_text:
                    failures["P07"].append(f"{tid} contains '{bad}'")
            if STANDALONE_TODO_RE.search(combined_text):
                failures["P07"].append(f"{tid} contains banned placeholder TODO/TBD")
            leaked_angle = KNOWN_ANGLE_LEAK_RE.findall(combined_text)
            if leaked_angle:
                failures["P07"].append(f"{tid} contains unreplaced angle-bracket placeholder(s): {leaked_angle}")

            cur_ver = str(contracts.get("contract_version", "v1.0"))
            cited = re.findall(r"version\s+(v\d+(?:\.\d+)*)", cp)
            def _vt(v: str) -> Tuple[int, ...]:
                return tuple(int(x) for x in v.lstrip("v").split("."))
            if not cited:
                failures["P07"].append(f"{tid} coder_prompt must cite the contract version (e.g., version {cur_ver} or later)")
            elif any(_vt(c) > _vt(cur_ver) for c in cited):
                failures["P07"].append(f"{tid} cites a contract version newer than {cur_ver}")

            for sid in list(e.get("stubs_in", [])) + list(e.get("stubs_out", [])):
                if f"STUB:{sid}" not in cp and sid not in cp:
                    failures["P08"].append(f"{tid} missing stub {sid}")

            if tid in raw_newline_ids or "\n" in obj or "\n" in cp or (vp and "\n" in str(vp)):
                failures["P09"].append(tid)

        return dict(failures)


def render_ticket_box(
    ticket: Dict[str, Any],
    prose: Dict[str, Any],
    global_data: Dict[str, Any],
    contracts: Dict[str, Any],
) -> str:
    tid = ticket["id"]
    c_ver = contracts.get("contract_version", "v1.0")
    tools_str = ", ".join(global_data.get("tool_allowlist", []))
    rules_block = (
        FIXED_GLOBAL_RULES.replace("<<TICKET_ID>>", tid)
        .replace("<<CONTRACT_VERSION>>", c_ver)
        .replace("<<TOOL_ALLOWLIST>>", tools_str)
    )

    ids_dict = global_data.get("ids", {})
    flat_id_text: Dict[str, str] = {}
    for group in ("W", "NFR", "J", "R", "C"):
        for k, v in ids_dict.get(group, {}).items():
            flat_id_text[k] = v
    flat_id_text.update(Q_TEXT)
    for _cid, _ctext in (global_data.get("companions") or {}).items():
        flat_id_text[_cid] = f"Companion feature: {_ctext}"

    ep_map = {
        ep["id"]: f"{ep['id']} ({ep.get('method')} {ep.get('path')})"
        for ep in contracts.get("endpoints", [])
        if isinstance(ep, dict) and "id" in ep
    }
    owns_str = ", ".join(ep_map.get(x, x) for x in ticket.get("owns", [])) or "None"
    cons_str = ", ".join(ep_map.get(x, x) for x in ticket.get("consumes", [])) or "None"

    stubs_reg = global_data.get("stubs_registry", {})
    stubs_in_str = (
        ", ".join(f"STUB:{s} ({stubs_reg.get(s, '')})" for s in ticket.get("stubs_in", [])) or "None"
    )
    stubs_out_str = (
        ", ".join(f"STUB:{s} ({stubs_reg.get(s, '')})" for s in ticket.get("stubs_out", [])) or "None"
    )

    expanded_reqs = [
        f"  * {req_id}: {flat_id_text.get(req_id, 'Requirement')}"
        for req_id in ticket.get("required_maps", [])
    ]
    criteria_lines = [
        f"  - ({', '.join(c.get('maps_to', []))}) {c.get('description')}"
        for c in prose.get("acceptance_criteria", [])
    ]

    v0_section = ""
    if prose.get("v0_prompt"):
        v0_section = f"\nUI / DESIGN DIRECTIVE:\n{prose['v0_prompt']}\n"

    ux_section = ""
    if prose.get("v0_prompt"):
        ux_section = "\nUI QUALITY BASELINE (fixed rules for this ticket):\n" + UI_BASELINE + "\n"
        if contracts.get("ux_ledger"):
            ux_section += "\nUX LEDGER (docs/SHARED_CONTRACTS.json -> ux_ledger):\n" + json.dumps(contracts["ux_ledger"], separators=(",", ":")) + "\n"

    return f"""=== BEGIN TICKET {tid} ===
METADATA
- Ticket: {tid} ({ticket['type']} | {ticket['layer']} | Tier: {ticket['tier']} | Priority: {ticket['priority']})
- Execution Group: {ticket['execution_group']} (Prerequisites: {', '.join(ticket.get('deps', [])) or 'None'})
- Compute Price Tier: {ticket.get('price_tier')} -> Switch IDE Model To: {ticket.get('recommended_model')}
- Estimated Effort: {ticket['hours']} hrs

AGENT PROMPT (Copy everything below into a new Agent Tab):
ROLE & GLOBAL RULES (G1-G7):
You are the assigned {ticket['layer']} Engineer for ticket {tid}.
{rules_block}

OBJECTIVE:
{prose.get('objective')}

SCOPE & CONTRACT SPEC:
- Contract File: docs/SHARED_CONTRACTS.json (version {c_ver} or later)
- Files to Create: {', '.join(ticket.get('create', [])) or 'None'}
- Files to Edit: {', '.join(ticket.get('edit', [])) or 'None'}
- Test Files: {', '.join(ticket.get('tests', [])) or 'None'}
- Endpoints Owned: {owns_str}
- Endpoints Consumed: {cons_str}
- Contract Entities: {', '.join(ticket.get('entities', [])) or 'None'}
- Stubs to Introduce: {stubs_in_str}
- Stubs to Remove: {stubs_out_str}

IMPLEMENTATION INSTRUCTIONS:
{prose.get('coder_prompt')}
{v0_section}{ux_section}
EXPANDED TRACEABILITY DEFINITIONS (Full Text for Mapped IDs):
{chr(10).join(expanded_reqs) if expanded_reqs else '  * None'}

ACCEPTANCE CRITERIA:
{chr(10).join(criteria_lines)}

VERIFICATION COMMANDS & OUTPUT SCHEMA:
- Run Commands: {' && '.join(prose.get('verify_commands', []))}
- Output Schema on SUBMIT: {json.dumps(prose.get('output_schema', {}))}
=== END TICKET {tid} ===
"""


def replay_chunks(chunks: List[Dict[str, Any]]) -> Tuple[Dict[str, Any], List[Dict[str, Any]], List[Dict[str, Any]], List[Dict[str, Any]], bool, Optional[str], Optional[str]]:
    global_data: Dict[str, Any] = {}
    contract_chunks: List[Dict[str, Any]] = []
    dag_entries: List[Dict[str, Any]] = []
    prose_chunks: List[Dict[str, Any]] = []
    has_plan_end = False
    last_chunk_type = None
    last_dag_id = None

    def upsert_entries(new_or_changed: List[Dict[str, Any]], remove_ids: Set[str]) -> None:
        nonlocal dag_entries
        if remove_ids:
            dag_entries = [e for e in dag_entries if e.get("id") not in remove_ids]
        idx_map = {e["id"]: i for i, e in enumerate(dag_entries) if isinstance(e, dict) and "id" in e}
        for item in new_or_changed:
            if not isinstance(item, dict) or "id" not in item:
                continue
            if item["id"] in idx_map:
                dag_entries[idx_map[item["id"]]] = item
            else:
                dag_entries.append(item)
                idx_map[item["id"]] = len(dag_entries) - 1

    for ch in chunks:
        ctype = ch.get("chunk_type")
        data = ch.get("data", {})
        if not isinstance(data, dict):
            data = {}
        if ctype in ("GLOBAL", "CONTRACTS", "DAG", "PLAN_END"):
            last_chunk_type = ctype
        if ctype == "GLOBAL":
            global_data = data
        elif ctype == "CONTRACTS":
            contract_chunks.append(data)
        elif ctype == "DAG":
            entries_list = data.get("entries", [])
            dag_entries.extend(entries_list)
            if entries_list and isinstance(entries_list[-1], dict) and "id" in entries_list[-1]:
                last_dag_id = entries_list[-1]["id"]
        elif ctype == "DAG_FIX":
            upsert_entries(data.get("entries", []), set(data.get("remove_ids", [])))
        elif ctype == "SCOPE_RESPONSE":
            if data.get("action") in ("APPROVE", "SPLIT"):
                upsert_entries(
                    list(data.get("changed_entries", [])) + list(data.get("new_entries", [])),
                    set(data.get("remove_ids", [])),
                )
                if isinstance(data.get("updated_shared_files"), dict):
                    global_data.setdefault("shared_files", {}).update(data["updated_shared_files"])
        elif ctype == "CONTRACT_BUMP":
            new_ver = data.get("new_version", "v1.1")
            new_c = dict(data.get("new_contracts", {}))
            new_c["contract_version"] = new_ver
            if data.get("changed_entities"):
                existing_ents = list(new_c.get("entities", []))
                new_c["entities"] = existing_ents + [e for e in data["changed_entities"] if e not in existing_ents]
            contract_chunks.append(new_c)
            upsert_entries(data.get("changed_entries", []), set())
        elif ctype == "TICKET_PROSE":
            prose_chunks.append(data)
        elif ctype == "PLAN_END":
            has_plan_end = True

    dag_entries = [PlanComputer.normalize_entry(x) for x in dag_entries]
    return global_data, contract_chunks, dag_entries, prose_chunks, has_plan_end, last_chunk_type, last_dag_id


def resolve_batch_selection(selector: str, batches: List[List[Dict[str, Any]]], enriched_map: Dict[str, Dict[str, Any]]) -> Tuple[str, List[Dict[str, Any]]]:
    if selector.isdigit():
        b_num = int(selector)
        if not (1 <= b_num <= len(batches)):
            print(f"[ERROR] Batch {b_num} out of range (1..{len(batches)})")
            sys.exit(1)
        return f"BATCH_{b_num}", batches[b_num - 1]
    tids = [x.strip() for x in selector.split(",") if x.strip()]
    selected = []
    for t in tids:
        if t not in enriched_map:
            print(f"[ERROR] Unknown ticket ID in selector '{selector}': {t}")
            sys.exit(1)
        selected.append(enriched_map[t])
    if not (1 <= len(selected) <= 4):
        print(f"[ERROR] Ticket selector must specify 1 to 4 tickets (got {len(selected)})")
        sys.exit(1)
    label = "_".join(tids)
    return label, selected


def main():
    parser = argparse.ArgumentParser(description="v10.8 Deterministic Validator, Event-Sourced State Machine & Box Renderer")
    parser.add_argument("input_file", help="Path to Stage 1 JSONL event log (e.g., docs/PLAN_STATE.jsonl)")
    parser.add_argument("--out-dir", default="docs", help="Output directory (default: docs)")
    parser.add_argument("--prompt-file", default=None, help="Master Prompt for slicing (default: first of master_prompt.txt, master_prompt_v10_8.txt, master_prompt_v10_7_1.txt, master_prompt_v10_7.txt, master_prompt_v10_6.txt found in cwd)")
    parser.add_argument("--verify-timeout", type=int, default=300, help="Seconds allowed per verify command (default 300)")
    parser.add_argument("--prepare-batch", metavar="BATCH_OR_TIDS", help="Batch number (e.g., 1) or comma-separated ticket IDs (e.g., FEAT-1,FEAT-2)")
    parser.add_argument("--render-batch", metavar="BATCH_OR_TIDS", help="Batch number (e.g., 1) or comma-separated ticket IDs")
    parser.add_argument("--prose-file", help="Optional separate JSONL file containing TICKET_PROSE lines")
    parser.add_argument("--claim", metavar="TICKET_ID", help="Transition PENDING/NEEDS_REWORK -> IN_PROGRESS if prose_status==OK & deps DONE")
    parser.add_argument("--submit", nargs="+", metavar=("TICKET_ID", "OUTPUT_JSON"), help="Validate output_schema and transition IN_PROGRESS -> IN_QA")
    parser.add_argument("--verify", metavar="TICKET_ID", help="Run verify_commands from PROSE.json; auto-pass on exit 0 or auto-fail CODE")
    parser.add_argument("--qa-pass", metavar="TICKET_ID", help="Transition IN_QA -> DONE")
    parser.add_argument("--set-status", nargs=2, metavar=("TICKET_ID", "STATUS"), help="Force-set ticket status (validated against allowed statuses)")
    parser.add_argument("--qa-fail", nargs="+", metavar=("TICKET_ID", "ARGS"), help="Deterministic QA failure router")
    parser.add_argument("--needed-files", default="", help="Comma-separated file paths when --qa-fail BUG_TYPE is SCOPE")
    parser.add_argument("--apply-stage3", help="Validate and append Stage 3 JSONL output (DAG_FIX, SCOPE_RESPONSE, CONTRACT_BUMP) to input_file")
    args = parser.parse_args()

    if not args.prompt_file:
        for cand in ("master_prompt.txt", "master_prompt_v10_8.txt", "master_prompt_v10_7_1.txt", "master_prompt_v10_7.txt", "master_prompt_v10_6.txt"):
            if os.path.exists(cand):
                args.prompt_file = cand
                break
    if not args.prompt_file or not os.path.exists(args.prompt_file):
        print(f"[WARN] prompt file not found ({args.prompt_file}); using embedded slices.", file=sys.stderr)

    os.makedirs(args.out_dir, exist_ok=True)
    status_path = os.path.join(args.out_dir, "STATUS.json")
    contracts_path = os.path.join(args.out_dir, "SHARED_CONTRACTS.json")
    computed_path = os.path.join(args.out_dir, "COMPUTED_PLAN.json")
    prose_store_path = os.path.join(args.out_dir, "PROSE.json")

    # Audit Fix #6: Extract GLOBAL_LAW dynamically from prompt_file when available
    global_slice = extract_prompt_slice(args.prompt_file, "GLOBAL_LAW", EMBEDDED_SLICE_GLOBAL)

    def load_status() -> Dict[str, Any]:
        if not os.path.exists(status_path):
            print(f"[ERROR] {status_path} not found. Run Stage 1 validation first.")
            sys.exit(1)
        with open(status_path, "r", encoding="utf-8") as f:
            return json.load(f)

    def save_status(data: Dict[str, Any]) -> None:
        with open(status_path, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2)

    def load_prose_store() -> Dict[str, Dict[str, Any]]:
        if os.path.exists(prose_store_path):
            with open(prose_store_path, "r", encoding="utf-8") as f:
                return json.load(f)
        return {}

    def save_prose_store(data: Dict[str, Dict[str, Any]]) -> None:
        with open(prose_store_path, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2)

    prose_file_ids: Set[str] = set()
    chunks, parse_errors, raw_newline_ids = TolerantParser.parse_file(args.input_file)
    if args.prose_file:
        p_chunks, p_errs, p_nl = TolerantParser.parse_file(args.prose_file)
        prose_file_ids = {c.get("data", {}).get("id") for c in p_chunks
                          if c.get("chunk_type") == "TICKET_PROSE" and isinstance(c.get("data"), dict)}
        chunks.extend(p_chunks)
        parse_errors.extend(p_errs)
        raw_newline_ids.update(p_nl)

    for ch in chunks:
        if ch.get("chunk_type") in ("EXCEPTION", "PLAN_FAILED"):
            print(json.dumps(ch, indent=2))
            sys.exit(1)

    global_data, contract_chunks, dag_entries, prose_chunks, has_plan_end, last_chunk_type, last_dag_id = replay_chunks(chunks)

    non_eof_errors = [e for e in parse_errors if "(EOF)" not in e]

    if not has_plan_end and not args.render_batch and not args.prepare_batch and not args.qa_fail and not args.apply_stage3 and not args.verify:
        resume_payload = {
            "action": "RESUME_FROM_LINE",
            "last_valid_chunk_type": last_chunk_type,
            "last_ticket_id": last_dag_id,
            "state": {
                "entries": dag_entries,
                "statuses": load_status().get("tickets", {}) if os.path.exists(status_path) else {},
                "params": global_data.get("params", {}),
                "shared_files": global_data.get("shared_files", {}),
                "contract_version": PlanComputer.merge_contracts(contract_chunks)["contract_version"],
            },
        }
        s3_slice = extract_prompt_slice(args.prompt_file, "STAGE_3", EMBEDDED_SLICE_STAGE3)
        print("⚠️ STAGE 1 OUTPUT TRUNCATED BEFORE PLAN_END! Paste this self-contained Stage 3 block into Architect Tab:\n")
        print(f"{global_slice}\n\n{s3_slice}\n")
        print(json.dumps(resume_payload, separators=(",", ":")))
        sys.exit(1)

    if non_eof_errors:
        print("=== PARSER ERRORS ===")
        for err in non_eof_errors:
            print(f" - {err}")
        sys.exit(1)

    contracts = PlanComputer.merge_contracts(contract_chunks)
    entry_map = {e["id"]: e for e in dag_entries if isinstance(e, dict) and "id" in e}

    stored_prose = load_prose_store()
    for p in prose_chunks:
        if isinstance(p, dict) and "id" in p:
            stored_prose[p["id"]] = p

    if args.set_status:
        tid, new_st = args.set_status
        new_st = new_st.upper()
        if new_st not in VALID_STATUSES:
            print(f"[ERROR] Invalid status '{new_st}'. Allowed: {sorted(VALID_STATUSES)}")
            sys.exit(1)
        st_data = load_status()
        if tid not in st_data["tickets"]:
            print(f"[ERROR] Unknown ticket ID: {tid}")
            sys.exit(1)
        st_data["tickets"][tid]["status"] = new_st
        save_status(st_data)
        print(f"✅ Updated {tid} status -> {new_st}")
        sys.exit(0)

    if args.claim:
        tid = args.claim
        st_data = load_status()
        if tid not in st_data["tickets"] or tid not in entry_map:
            print(f"[ERROR] Unknown ticket ID: {tid}")
            sys.exit(1)
        t_info = st_data["tickets"][tid]
        if t_info.get("prose_status") != "OK" or tid not in stored_prose:
            print(
                f"❌ Cannot CLAIM {tid}: prose_status is '{t_info.get('prose_status', 'MISSING')}' "
                f"(must be 'OK' in docs/STATUS.json and present in docs/PROSE.json). Run --render-batch first."
            )
            sys.exit(1)
        dag_deps = entry_map[tid].get("deps", [])
        unmet = [d for d in dag_deps if st_data["tickets"].get(d, {}).get("status") != "DONE"]
        if unmet:
            print(f"❌ Cannot CLAIM {tid}: prerequisite tickets not DONE: {unmet}")
            sys.exit(1)
        if t_info["status"] not in ("PENDING", "NEEDS_REWORK"):
            print(f"❌ Cannot CLAIM {tid}: current status is {t_info['status']} (expected PENDING or NEEDS_REWORK)")
            sys.exit(1)
        t_info["status"] = "IN_PROGRESS"
        save_status(st_data)
        print(f"✅ CLAIMED {tid}: status -> IN_PROGRESS")
        sys.exit(0)

    if args.submit:
        tid = args.submit[0]
        raw_out = args.submit[1] if len(args.submit) > 1 else None
        st_data = load_status()
        if tid not in st_data["tickets"]:
            print(f"[ERROR] Unknown ticket ID: {tid}")
            sys.exit(1)
        t_info = st_data["tickets"][tid]
        if t_info["status"] != "IN_PROGRESS":
            print(f"❌ Cannot SUBMIT {tid}: current status is {t_info['status']} (expected IN_PROGRESS)")
            sys.exit(1)
        expected_schema = stored_prose.get(tid, {}).get("output_schema", {})
        if expected_schema and raw_out is None:
            print(f"❌ Cannot SUBMIT {tid}: output JSON required matching schema keys {list(expected_schema.keys())}")
            sys.exit(1)
        try:
            parsed_out = json.loads(raw_out) if raw_out else {}
        except json.JSONDecodeError as e:
            print(f"❌ Invalid OUTPUT JSON on SUBMIT: {e}")
            sys.exit(1)
        if not isinstance(parsed_out, dict):
            print("❌ OUTPUT JSON must be a JSON object.")
            sys.exit(1)
        if expected_schema:
            missing_keys = set(expected_schema.keys()) - set(parsed_out.keys())
            if missing_keys:
                print(f"❌ OUTPUT JSON for {tid} is missing required output_schema keys: {sorted(missing_keys)}")
                sys.exit(1)
        t_info["last_output"] = parsed_out
        t_info["status"] = "IN_QA"
        save_status(st_data)
        print(f"✅ SUBMITTED {tid}: output_schema verified, status -> IN_QA")
        sys.exit(0)

    if args.qa_pass:
        tid = args.qa_pass
        st_data = load_status()
        if tid not in st_data["tickets"]:
            print(f"[ERROR] Unknown ticket ID: {tid}")
            sys.exit(1)
        t_info = st_data["tickets"][tid]
        if t_info["status"] != "IN_QA":
            print(f"❌ Cannot QA_PASS {tid}: current status is {t_info['status']} (must be IN_QA)")
            sys.exit(1)
        t_info["status"] = "DONE"
        save_status(st_data)
        print(f"✅ QA PASSED {tid}: status -> DONE")
        sys.exit(0)

    if args.verify:
        tid = args.verify
        st_data = load_status()
        if tid not in st_data["tickets"] or tid not in entry_map:
            print(f"[ERROR] Unknown ticket ID: {tid}")
            sys.exit(1)
        if st_data["tickets"][tid]["status"] != "IN_QA":
            print(f"❌ Cannot VERIFY {tid}: current status is {st_data['tickets'][tid]['status']} (SUBMIT ticket to IN_QA first)")
            sys.exit(1)
        v_cmds = stored_prose.get(tid, {}).get("verify_commands", [])
        if not v_cmds:
            print(f"ℹ️ No verify_commands defined for {tid}. Auto-passing QA.")
            st_data["tickets"][tid]["status"] = "DONE"
            save_status(st_data)
            print(f"✅ QA PASSED {tid}: status -> DONE")
            sys.exit(0)
        for cmd in v_cmds:
            print(f"⚙️ Running verify command for {tid}: {cmd}")
            try:
                proc = subprocess.run(cmd, shell=True, capture_output=True, text=True, timeout=args.verify_timeout)
            except subprocess.TimeoutExpired:
                print(f"❌ Command timed out after {args.verify_timeout}s: {cmd}")
                args.qa_fail = [tid, "CODE", f"Command `{cmd}` timed out after {args.verify_timeout}s"]
                break
            if proc.returncode != 0:
                err_out = (proc.stderr or proc.stdout or f"Command '{cmd}' exited with {proc.returncode}").strip()
                err_summary = " | ".join(err_out.splitlines()[-5:])
                print(f"❌ Command failed (exit {proc.returncode}): {err_summary}")
                args.qa_fail = [tid, "CODE", f"Command `{cmd}` failed: {err_summary}"]
                break
        else:
            st_data["tickets"][tid]["status"] = "DONE"
            save_status(st_data)
            print(f"✅ ALL VERIFY COMMANDS EXITED 0! {tid} status -> DONE")
            sys.exit(0)

    if args.qa_fail:
        tid = args.qa_fail[0]
        if len(args.qa_fail) == 2 and args.qa_fail[1].strip().startswith("{"):
            try:
                payload = json.loads(args.qa_fail[1])
                if payload.get("action") == "SCOPE_REQUEST":
                    bug_type = "SCOPE"
                    failures_text = payload.get("reason", "")
                    needed_files_list = payload.get("needed_files", [])
                elif payload.get("action") == "CONTRACT_BUG":
                    bug_type = "CONTRACT"
                    failures_text = payload.get("evidence", "")
                    needed_files_list = []
                else:
                    bug_type = "CODE"
                    failures_text = "Raw JSON payload fallback"
                    needed_files_list = []
            except Exception:
                bug_type = "CODE"
                failures_text = args.qa_fail[1]
                needed_files_list = []
        else:
            bug_type = args.qa_fail[1].upper() if len(args.qa_fail) > 1 else "CODE"
            failures_text = " ".join(args.qa_fail[2:]) if len(args.qa_fail) > 2 else ""
            needed_files_list = [x.strip() for x in args.needed_files.split(",") if x.strip()]

        st_data = load_status()
        if tid not in st_data["tickets"] or tid not in entry_map:
            print(f"[ERROR] Unknown ticket ID: {tid}")
            sys.exit(1)

        t_state = st_data["tickets"][tid]
        if bug_type == "CODE" and t_state["status"] != "IN_QA":
            print(f"❌ Cannot record QA_FAIL (CODE) for {tid}: status is {t_state['status']} (must be IN_QA)")
            sys.exit(1)
        allowed_states = ("PENDING", "NEEDS_REWORK", "IN_PROGRESS", "IN_QA") if bug_type == "ENV" else ("IN_PROGRESS", "IN_QA")
        if bug_type in ("CONTRACT", "SCOPE", "ENV") and t_state["status"] not in allowed_states:
            print(f"❌ Cannot record QA_FAIL ({bug_type}) for {tid}: status is {t_state['status']} (must be one of {allowed_states})")
            sys.exit(1)

        t_entry = entry_map[tid]
        state_snapshot = {
            "entries": dag_entries,
            "statuses": {k: v["status"] for k, v in st_data["tickets"].items()},
            "params": global_data.get("params", {}),
            "shared_files": global_data.get("shared_files", {}),
            "contract_version": contracts["contract_version"],
        }
        s3_slice = extract_prompt_slice(args.prompt_file, "STAGE_3", EMBEDDED_SLICE_STAGE3)

        if bug_type == "ENV":
            t_state["status"] = "ESCALATED"
            save_status(st_data)
            print(f"🚨 TICKET {tid} ESCALATED TO HUMAN (ENV FAILURE): {failures_text}")
            sys.exit(0)

        if bug_type == "CONTRACT":
            t_state["status"] = "BLOCKED"
            save_status(st_data)
            payload = {
                "action": "CONTRACT_BUG",
                "ticket_id": tid,
                "evidence": failures_text,
                "state": state_snapshot,
            }
            print(f"⏸️ {tid} marked BLOCKED. Paste this self-contained Stage 3 block into Architect Tab:\n")
            print(f"{global_slice}\n\n{s3_slice}\n")
            print(json.dumps(payload, separators=(",", ":")))
            sys.exit(0)

        if bug_type == "SCOPE":
            t_state["status"] = "BLOCKED"
            save_status(st_data)
            payload = {
                "action": "SCOPE_REQUEST",
                "ticket_id": tid,
                "needed_files": needed_files_list,
                "reason": failures_text,
                "state": state_snapshot,
            }
            print(f"⏸️ {tid} marked BLOCKED. Paste this self-contained Stage 3 block into Architect Tab:\n")
            print(f"{global_slice}\n\n{s3_slice}\n")
            print(json.dumps(payload, separators=(",", ":")))
            sys.exit(0)

        t_state["attempts"] = int(t_state.get("attempts", 0)) + 1
        failure_num = t_state["attempts"]
        if failure_num >= 3:
            t_state["status"] = "ESCALATED"
            save_status(st_data)
            print(
                f"🚨 TICKET {tid} ESCALATED TO HUMAN AFTER {failure_num} FAILED VERIFICATIONS!\n"
                f"Summary of failures: {failures_text}\n"
                f"Human decision required: manual fix guidance, adjust scope, or drop ticket."
            )
            sys.exit(0)

        t_state["status"] = "NEEDS_REWORK"
        save_status(st_data)
        t_prose = stored_prose.get(tid, {})
        obj_text = t_prose.get("objective", t_entry.get("title", "Complete ticket deliverable"))
        allowed_scope = ", ".join(list(t_entry.get("create", [])) + list(t_entry.get("edit", [])))
        v_cmds = " && ".join(t_prose.get("verify_commands", ["npm test"]))
        c_ver = contracts.get("contract_version", "v1.0")
        print(
            f"=== BEGIN REWORK {tid} (Failure {failure_num} of 3) ===\n"
            f"Ticket {tid} failed verification (Failure {failure_num} of 3).\n"
            f"Objective: {obj_text}\n"
            f"Reported Failures: {failures_text}\n"
            f"Allowed File Scope (Create/Edit): {allowed_scope}\n"
            f"Contract Reference: docs/SHARED_CONTRACTS.json (version {c_ver} or later)\n"
            f"Instructions: Fix every reported failure strictly inside the allowed file scope above. "
            f"Do not introduce placeholders or edit contracts. Re-run `{v_cmds}` until exit code 0, "
            f"then reply `CLAIM {tid}` followed by `SUBMIT {tid}`.\n"
            f"=== END REWORK {tid} ==="
        )
        sys.exit(0)

    s3_chunks_to_append: List[Dict[str, Any]] = []
    if args.apply_stage3:
        s3_chunks, s3_errs, _ = TolerantParser.parse_file(args.apply_stage3)
        if s3_errs:
            print(f"[ERROR] Could not parse Stage 3 file: {s3_errs}")
            sys.exit(1)
        _terminal = [c for c in s3_chunks if c.get("chunk_type") in ("PLAN_FAILED", "EXCEPTION")]
        if _terminal:
            print(json.dumps(_terminal[0], indent=2))
            print("[ERROR] PLAN_FAILED/EXCEPTION is a report for the human, not a plan change. Not applied (it would poison the event log). Escalate or adjust scope/budget.")
            sys.exit(1)
        s3_chunks_to_append = [c for c in s3_chunks if c.get("chunk_type") != "PLAN_END"]
        global_data, contract_chunks, dag_entries, _, _, _, _ = replay_chunks(chunks + s3_chunks_to_append)
        contracts = PlanComputer.merge_contracts(contract_chunks)

    dag_info = PlanComputer.analyze_dag(dag_entries)
    s_failures = StructureValidator.validate(global_data, contracts, dag_entries, dag_info)

    if s_failures:
        st_round = 1
        if os.path.exists(status_path):
            st_tmp = load_status()
            st_round = int(st_tmp.get("structure_retry_round", 0)) + 1
            st_tmp["structure_retry_round"] = st_round
            save_status(st_tmp)
        else:
            save_status({"contract_version": contracts["contract_version"], "structure_retry_round": 1, "tickets": {}})

        print(f"❌ STRUCTURE VALIDATION FAILED (S01-S21) — Round {st_round} of 2:")
        for k in sorted(s_failures):
            print(f"  {k}: {s_failures[k]}")

        if st_round > 2:
            print("\n🚨 PLAN_FAILED: Maximum 2 structure retry rounds exceeded. Escalating to human.")
            sys.exit(1)

        state_snapshot = {
            "entries": dag_entries,
            "statuses": {k: v["status"] for k, v in load_status().get("tickets", {}).items()} if os.path.exists(status_path) else {},
            "params": global_data.get("params", {}),
            "shared_files": global_data.get("shared_files", {}),
            "contract_version": contracts["contract_version"],
        }
        retry_msg = {
            "action": "RETRY_STRUCTURE",
            "round": st_round,
            "validator_report": s_failures,
            "state": state_snapshot,
        }
        s3_slice = extract_prompt_slice(args.prompt_file, "STAGE_3", EMBEDDED_SLICE_STAGE3)
        print("\n📋 PASTE THIS SELF-CONTAINED STAGE 3 RETRY BLOCK INTO YOUR ARCHITECT TAB:\n")
        print(f"{global_slice}\n\n{s3_slice}\n")
        print(json.dumps(retry_msg, separators=(",", ":")))
        sys.exit(1)

    if args.apply_stage3 and s3_chunks_to_append:
        with open(args.input_file, "a", encoding="utf-8") as f:
            f.write("\n")
            for sc in s3_chunks_to_append:
                f.write(json.dumps(sc, separators=(",", ":")) + "\n")

        st_data = load_status()
        for ch in s3_chunks_to_append:
            ctype, data = ch.get("chunk_type"), ch.get("data", {})
            if ctype == "SCOPE_RESPONSE":
                act = data.get("action")
                tid = data.get("ticket_id")
                if act == "REJECT":
                    if tid in st_data["tickets"]:
                        st_data["tickets"][tid]["status"] = "NEEDS_REWORK"
                    print(f"ℹ️ SCOPE_REQUEST REJECTED for {tid} -> status set to NEEDS_REWORK.")
                else:
                    for rid in data.get("remove_ids", []):
                        st_data["tickets"].pop(rid, None)
                    for ne in data.get("new_entries", []):
                        st_data["tickets"][ne["id"]] = {
                            "status": "PENDING",
                            "attempts": 0,
                            "prose_retries": 0,
                            "prose_status": "MISSING",
                            "last_output": {},
                        }
                    if tid in st_data["tickets"] and st_data["tickets"][tid]["status"] == "BLOCKED":
                        st_data["tickets"][tid]["status"] = "PENDING"
                    refresh_ids = (
                        set(data.get("prose_refresh_ids", []))
                        | {ce["id"] for ce in data.get("changed_entries", [])}
                        | {ne["id"] for ne in data.get("new_entries", [])}
                    )
                    for r_id in refresh_ids:
                        if r_id in st_data["tickets"] and st_data["tickets"][r_id]["prose_status"] == "OK":
                            st_data["tickets"][r_id]["prose_status"] = "STALE"
                    print(f"✅ Persisted SCOPE_RESPONSE ({act}) to {args.input_file}. Tickets needing prose: {sorted(refresh_ids)}")
            elif ctype == "CONTRACT_BUMP":
                new_ver = data.get("new_version", "v1.1")
                st_data["contract_version"] = new_ver
                refresh_set = set(data.get("prose_refresh_ids", []))
                active_halted = []
                for inv_id in data.get("invalidated_ids", []):
                    if inv_id in st_data["tickets"]:
                        prev_st = st_data["tickets"][inv_id]["status"]
                        if prev_st in ("IN_PROGRESS", "IN_QA"):
                            active_halted.append(f"{inv_id} (was {prev_st})")
                        if prev_st in ("DONE", "IN_PROGRESS", "IN_QA", "BLOCKED"):
                            st_data["tickets"][inv_id]["status"] = "NEEDS_REWORK"
                        if inv_id in refresh_set and st_data["tickets"][inv_id]["prose_status"] == "OK":
                            st_data["tickets"][inv_id]["prose_status"] = "STALE"
                print(
                    f"✅ Persisted CONTRACT_BUMP ({new_ver}) to {args.input_file}. "
                    f"Prose refresh required for: {sorted(refresh_set)}"
                )
                if active_halted:
                    print(
                        f"⚠️ URGENT — HALT ACTIVE AGENT TABS IMMEDIATELY: {active_halted}\n"
                        f"   Stop tabs, refresh prose if STALE, and re-claim against docs/SHARED_CONTRACTS.json ({new_ver})."
                    )
            elif ctype == "CONTRACT_BUG_REJECTED":
                tid = data.get("ticket_id")
                if tid in st_data["tickets"]:
                    st_data["tickets"][tid]["status"] = "NEEDS_REWORK"
                print(f"ℹ️ CONTRACT_BUG_REJECTED for {tid} -> status set to NEEDS_REWORK: {data.get('reason')}")
        save_status(st_data)

    params = global_data.get("params", {})
    enriched = []
    for e in dag_entries:
        tid = e["id"]
        q_rules = PlanComputer.compute_required_q_rules(e, params)
        req_maps = PlanComputer.compute_required_maps(e, q_rules)
        ui_ticket = PlanComputer.is_ui_ticket(e, params)
        enriched.append({
            **e,
            "execution_group": dag_info["exec_group"].get(tid, 1),
            "priority": dag_info["priority"].get(tid, "P1"),
            "contract_version_ref": contracts.get("contract_version", "v1.0"),
            "status_initial": "PENDING",
            "required_quality_rules": q_rules,
            "required_maps": req_maps,
            "ui_ticket": ui_ticket,
        })

    enriched.sort(key=lambda x: (x["execution_group"], TYPE_RANK.get(x.get("type", ""), 99), x["id"]))
    enriched_map = {t["id"]: t for t in enriched}
    batches = [enriched[i : i + 4] for i in range(0, len(enriched), 4)]

    with open(contracts_path, "w", encoding="utf-8") as f:
        json.dump(contracts, f, indent=2)

    if not os.path.exists(status_path):
        st_init = {
            "contract_version": contracts["contract_version"],
            "structure_retry_round": 0,
            "tickets": {
                t["id"]: {
                    "status": "PENDING",
                    "attempts": 0,
                    "prose_retries": 0,
                    "prose_status": "MISSING",
                    "last_output": {},
                }
                for t in enriched
            },
        }
        save_status(st_init)
    else:
        st_data = load_status()
        st_data["structure_retry_round"] = 0
        st_data["contract_version"] = contracts["contract_version"]
        for t in enriched:
            if t["id"] not in st_data["tickets"]:
                st_data["tickets"][t["id"]] = {
                    "status": "PENDING",
                    "attempts": 0,
                    "prose_retries": 0,
                    "prose_status": "MISSING",
                    "last_output": {},
                }
        save_status(st_data)

    with open(computed_path, "w", encoding="utf-8") as f:
        json.dump(
            {
                "global": global_data,
                "contracts": contracts,
                "enriched_tickets": enriched,
                "batches": [{"batch": i + 1, "ticket_ids": [t["id"] for t in b], "tickets": b} for i, b in enumerate(batches)],
            },
            f,
            indent=2,
        )

    if args.prepare_batch is not None:
        label, batch_tickets = resolve_batch_selection(args.prepare_batch, batches, enriched_map)
        leaf_dt_keys = PlanComputer.get_leaf_token_keys(contracts.get("design_tokens", {}))
        payload = {
            "CONTEXT": {
                "contract_version": contracts["contract_version"],
                "tool_allowlist": global_data.get("tool_allowlist", []),
                "ids": global_data.get("ids", {}),
                "endpoints": [
                    {"id": ep["id"], "method": ep.get("method"), "path": ep.get("path"), "visibility": ep.get("visibility")}
                    for ep in contracts.get("endpoints", [])
                ],
                "entities": contracts.get("entities", []),
                "design_token_keys": leaf_dt_keys,
            },
            "BATCH": batch_tickets,
        }
        s2_slice = extract_prompt_slice(args.prompt_file, "STAGE_2", EMBEDDED_SLICE_STAGE2)
        print(f"📋 COPY-PASTE THIS SELF-CONTAINED STAGE 2 PROMPT FOR {label} (Works in any fresh or existing tab):\n")
        print(f"{global_slice}\n\n{s2_slice}\n")
        print("STAGE_2_BATCH")
        print(json.dumps(payload, separators=(",", ":")))
        sys.exit(0)

    if args.render_batch is not None:
        label, batch_tickets = resolve_batch_selection(args.render_batch, batches, enriched_map)
        candidate_prose = [stored_prose[t["id"]] for t in batch_tickets if t["id"] in stored_prose]
        st_data = load_status()
        stale_missing = [
            t["id"] for t in batch_tickets
            if st_data["tickets"].get(t["id"], {}).get("prose_status") == "STALE" and t["id"] not in prose_file_ids
        ]
        if stale_missing:
            print(f"❌ STALE prose for {stale_missing}: a contract/scope change invalidated it. Re-run --prepare-batch, get fresh TICKET_PROSE, and pass it with --prose-file.")
            sys.exit(1)
        p_failures = ProseValidator.validate(candidate_prose, batch_tickets, global_data, contracts, raw_newline_ids)

        if p_failures:
            offending_tids = set()
            for msg_list in p_failures.values():
                for m in msg_list:
                    offending_tids.add(m.split()[0])

            max_p_round = 1
            escalated_tids = []
            for otid in offending_tids:
                if otid in st_data["tickets"]:
                    st_data["tickets"][otid]["prose_retries"] = int(st_data["tickets"][otid].get("prose_retries", 0)) + 1
                    r_cnt = st_data["tickets"][otid]["prose_retries"]
                    max_p_round = max(max_p_round, r_cnt)
                    if r_cnt > 2:
                        st_data["tickets"][otid]["status"] = "ESCALATED"
                        escalated_tids.append(otid)
            save_status(st_data)

            print(f"❌ PROSE VALIDATION FAILED FOR {label} (P01-P10):")
            for k in sorted(p_failures):
                print(f"  {k}: {p_failures[k]}")

            if escalated_tids:
                print(f"\n🚨 ESCALATED TO HUMAN: Tickets {escalated_tids} exceeded 2 prose retry rounds.")
                sys.exit(1)

            leaf_dt_keys = PlanComputer.get_leaf_token_keys(contracts.get("design_tokens", {}))
            # Audit Fix #1: Complete CONTEXT included in RETRY_PROSE
            retry_prose = {
                "action": "RETRY_PROSE",
                "round": max_p_round,
                "validator_report": p_failures,
                "context": {
                    "contract_version": contracts["contract_version"],
                    "tool_allowlist": global_data.get("tool_allowlist", []),
                    "ids": global_data.get("ids", {}),
                    "endpoints": [
                        {"id": ep["id"], "method": ep.get("method"), "path": ep.get("path"), "visibility": ep.get("visibility")}
                        for ep in contracts.get("endpoints", [])
                    ],
                    "entities": contracts.get("entities", []),
                    "design_token_keys": leaf_dt_keys,
                },
                "batch": [t for t in batch_tickets if t["id"] in offending_tids],
                "state": {
                    "entries": dag_entries,
                    "statuses": {k: v["status"] for k, v in st_data["tickets"].items()},
                    "params": global_data.get("params", {}),
                    "shared_files": global_data.get("shared_files", {}),
                    "contract_version": contracts["contract_version"],
                },
            }
            s2_slice = extract_prompt_slice(args.prompt_file, "STAGE_2", EMBEDDED_SLICE_STAGE2)
            s3_slice = extract_prompt_slice(args.prompt_file, "STAGE_3", EMBEDDED_SLICE_STAGE3)
            print("\n📋 PASTE THIS SELF-CONTAINED RETRY_PROSE BLOCK INTO YOUR ARCHITECT TAB:\n")
            print(f"{global_slice}\n\n{s2_slice}\n\n{s3_slice}\n")
            print(json.dumps(retry_prose, separators=(",", ":")))
            sys.exit(1)

        save_prose_store(stored_prose)
        for t in batch_tickets:
            if t["id"] in st_data["tickets"]:
                st_data["tickets"][t["id"]]["prose_retries"] = 0
                st_data["tickets"][t["id"]]["prose_status"] = "OK"
        save_status(st_data)

        boxes_out = "\n".join(
            render_ticket_box(t, stored_prose[t["id"]], global_data, contracts) for t in batch_tickets
        )
        box_file = os.path.join(args.out_dir, f"{label}_BOXES.txt")
        with open(box_file, "w", encoding="utf-8") as f:
            f.write(boxes_out)
        print(f"✅ {label} PROSE VALIDATED & SAVED TO {prose_store_path}! Self-contained boxes written to: {box_file}\n")
        print(boxes_out)
        sys.exit(0)

    print("✅ STAGE 1 STRUCTURE VALIDATED! (0 Errors across S01-S21)")
    print(f"📁 Contracts: {contracts_path} | Status: {status_path} | Computed Plan: {computed_path}")
    for i, b in enumerate(batches, 1):
        print(f"  Batch {i}: {', '.join(t['id'] + ' (Grp ' + str(t['execution_group']) + ')' for t in b)}")
    print("\nNext step: python validate.py docs/PLAN_STATE.jsonl --prepare-batch 1")


if __name__ == "__main__":
    main()
#!/usr/bin/env python3
"""selftest_validate.py - regression tests for validate.py v10.8. Run: python selftest_validate.py"""
import json, os, subprocess, sys, tempfile, shutil

HERE = os.path.dirname(os.path.abspath(__file__))
VAL = os.path.join(HERE, "validate.py")
sys.path.insert(0, HERE)
import validate as V

def ent(id, ty, layer, pt, model, deps, h, **kw):
    e = {"id": id, "type": ty, "title": "t " + id, "tier": "MVP", "layer": layer, "price_tier": pt,
         "recommended_model": model, "deps": deps, "hours": h, "owns": [], "consumes": [], "entities": [],
         "nfr": [], "judging": [], "workflows": [], "tests_workflows": [], "risks": [], "constraints": [],
         "stubs_in": [], "stubs_out": [], "create": [], "edit": [], "tests": []}
    e.update(kw); return e

LEDGER = {"notes_view": {"states": ["loading", "empty", "error"], "interactions": ["add note"],
          "a11y": ["focus ring"], "responsive": ["stack on phone"], "microcopy": ["No notes yet"]}}
TOKENS = {"color": {"primary": "#2563EB", "background": "#FFFFFF", "text": "#111827"}, "radius": {"md": "8px"},
          "font": {"base": "Inter"}, "spacing": {"md": "16px"}, "shadow": {"md": "0 1px 3px #0003"}, "motion": {"base": "150ms"}}

def base_plan(shared_readme=True, ux=True, tokens=None, ledger=None, companions=True, map_search=True):
    shared = {"docker-compose.yml": "SCAFF-1"}
    if shared_readme: shared["README.md"] = "INTEG-1"
    g = {"chunk_type": "GLOBAL", "data": {"schema_version": "10.8",
         "params": {"budget": 24, "coder_count": 2, "qa_count": 0, "lean_mode": False, "ui_present": True,
                    "ai_present": False, "docker_present": True, "auth_required": False, "dataset_needed": False,
                    "terminal_present": True},
         "model_map": {"HIGH": "M-R", "UI": "M-F", "FAST": "M-Fast"},
         "ids": {"W": {"W1": "save note"}, "NFR": {}, "J": {"J1": "e2e"}, "R": {}, "C": {}},
         "module_paths": {"web": "apps/web"}, "shared_files": shared, "stubs_registry": {},
         "tool_allowlist": ["terminal", "file_edit"], "assumptions": [],
         "companions": ({"SEARCH_FILTER": "Search and filter notes", "TOASTS": "Success and error toasts"} if companions else {})}}
    c1d = {"contract_version": "v1.0",
           "endpoints": [{"id": "E1", "method": "POST", "path": "/api/notes", "visibility": "public"},
                         {"id": "E2", "method": "GET", "path": "/api/health", "visibility": "health"}],
           "entities": ["Note", "NoteCreate", "Health", "ErrorEnvelope"]}
    if ux: c1d["ux_ledger"] = LEDGER if ledger is None else ledger
    c1 = {"chunk_type": "CONTRACTS", "data": c1d}
    c2 = {"chunk_type": "CONTRACTS", "data": {"schemas": {"Note": {"id": "uuid"}}, "db": {}, "enums": {},
          "design_tokens": TOKENS if tokens is None else tokens}}
    D = [
     ent("SCAFF-1","SCAFFOLD","FULLSTACK","FAST","M-Fast",[],2,entities=["ErrorEnvelope"],
         create=["apps/web/README.md","apps/web/.env.example","apps/web/Dockerfile","docker-compose.yml","apps/web/tests/b.test.ts"],tests=["apps/web/tests/b.test.ts"]),
     ent("SKEL-1","SKELETON","FULLSTACK","HIGH","M-R",["SCAFF-1"],4,owns=["E1","E2"],consumes=["E1"],entities=["Note","NoteCreate","Health"],
         workflows=["W1"],tests_workflows=["W1"],judging=["J1"],companions=["TOASTS"],create=["apps/web/src/page.tsx","apps/web/tests/n.test.ts"],edit=["docker-compose.yml"],tests=["apps/web/tests/n.test.ts"]),
     ent("FEAT-1","FEATURE","BACKEND","HIGH","M-R",["SKEL-1"],3,companions=(["SEARCH_FILTER"] if map_search else []),create=["apps/web/src/lib/search.ts","apps/web/scripts/demo.sh","apps/web/tests/s.test.ts"],tests=["apps/web/tests/s.test.ts"]),
     ent("INFRA-1","INFRA","INFRA","FAST","M-Fast",["FEAT-1"],2,create=["apps/web/infra.yml"]),
     ent("INTEG-1","INTEGRATION","FULLSTACK","FAST","M-Fast",["FEAT-1","INFRA-1","SKEL-1"],2,create=["README.md"]),
     ent("DEMO-1","DEMO","FULLSTACK","FAST","M-Fast",["INTEG-1"],1,create=["apps/web/seed.ts"]),
    ]
    lines = [g, c1, c2] + [{"chunk_type": "DAG", "data": {"entries": D[i:i+4]}} for i in range(0, len(D), 4)] + [{"chunk_type": "PLAN_END"}]
    return lines

def write_jsonl(path, lines):
    with open(path, "w") as f:
        for l in lines: f.write(json.dumps(l, separators=(",", ":")) + "\n")

def prose(id, cp, maps, vp=None, vc=None):
    d = {"id": id, "objective": "Do the ticket work.", "coder_prompt": cp,
         "acceptance_criteria": [{"description": "Works as specified", "maps_to": maps}],
         "verify_commands": vc or ["echo ok"], "output_schema": {"files_created": "string[]", "test_result": "string"}}
    if vp: d["v0_prompt"] = vp
    return {"chunk_type": "TICKET_PROSE", "data": d}

TOOLS = "No placeholders; use only tools terminal, file_edit."
results = []
def check(name, cond, detail=""):
    results.append(bool(cond)); print(("PASS " if cond else "FAIL ") + name + ("" if cond else f"  -> {detail}"))

def run(*a, cwd):
    p = subprocess.run([sys.executable, "-X", "utf8", VAL, *a], capture_output=True, text=True, encoding="utf-8", errors="replace", cwd=cwd)
    out = (p.stdout or "") + (p.stderr or "")
    return p.returncode, out
tmp = tempfile.mkdtemp()
try:
    plan = os.path.join(tmp, "plan.jsonl"); write_jsonl(plan, base_plan(ux=True))
    rc, out = run("--help", cwd=tmp); check("E1 --help starts (argparse metavar)", rc == 0, out[-200:])
    rc, out = run(plan, "--out-dir", "d", cwd=tmp); check("valid plan passes S01-S21", "STRUCTURE VALIDATED" in out, out[-300:])
    sc = json.load(open(os.path.join(tmp, "d", "SHARED_CONTRACTS.json")))
    check("v10.7 ux_ledger kept in SHARED_CONTRACTS.json", "ux_ledger" in sc and sc["ux_ledger"])

    p2 = os.path.join(tmp, "noreadme.jsonl"); write_jsonl(p2, base_plan(shared_readme=False))
    rc, out = run(p2, "--out-dir", "d2", cwd=tmp); check("E4 README outside shared_files is caught (S15)", "S15" in out, out[-200:])

    pr = os.path.join(tmp, "prose.jsonl")
    write_jsonl(pr, [prose("FEAT-1", "Create apps/web/src/lib/search.ts, apps/web/scripts/demo.sh and apps/web/tests/s.test.ts after reading docs/SHARED_CONTRACTS.json version v1.0 or later. " + TOOLS, ["Q1", "Q2", "Q9", "SEARCH_FILTER"]),
                     prose("SCAFF-1", "Create the baseline files after reading ErrorEnvelope in docs/SHARED_CONTRACTS.json version v1.0 or later. " + TOOLS, ["Q1", "Q2", "Q3", "Q4"])])
    rc, out = run(plan, "--out-dir", "d", "--render-batch", "FEAT-1,SCAFF-1", "--prose-file", pr, cwd=tmp)
    check("E2 file paths (search.ts, demo.sh) not flagged as tools; E3 non-UI FULLSTACK ticket needs no v0_prompt; Q9 id valid", "VALIDATED" in out, out[:400])

    write_jsonl(pr, [prose("FEAT-1", "Use the browser to check it. version v1.0 or later. " + TOOLS, ["Q1", "Q2", "SEARCH_FILTER"])])
    rc, out = run(plan, "--out-dir", "d", "--render-batch", "FEAT-1", "--prose-file", pr, cwd=tmp)
    check("P04 still catches a real unauthorized tool word", "browser" in out and rc == 1, out[:300])

    rc, out = run(plan, "--out-dir", "d", "--qa-fail", "FEAT-1", "ENV", "baseline red", cwd=tmp)
    check("E5 ENV failure accepted on PENDING ticket", "ESCALATED" in out, out[-200:])

    # stale enforcement
    write_jsonl(pr, [prose("SCAFF-1", "Create the baseline files after reading ErrorEnvelope in docs/SHARED_CONTRACTS.json version v1.0 or later. " + TOOLS, ["Q1", "Q2", "Q3", "Q4"])])
    run(plan, "--out-dir", "d", "--render-batch", "SCAFF-1", "--prose-file", pr, cwd=tmp)
    bump = os.path.join(tmp, "bump.jsonl")
    write_jsonl(bump, [{"chunk_type": "CONTRACT_BUMP", "data": {"new_version": "v1.1", "changed_entities": [], "changed_endpoints": [], "new_contracts": {}, "invalidated_ids": ["SCAFF-1"], "prose_refresh_ids": ["SCAFF-1"], "changed_entries": []}}])
    run(plan, "--out-dir", "d", "--apply-stage3", bump, cwd=tmp)
    rc, out = run(plan, "--out-dir", "d", "--render-batch", "SCAFF-1", cwd=tmp)
    check("E6 STALE prose cannot be re-rendered without fresh prose", rc == 1 and "STALE" in out, out[:300])
    rc, out = run(plan, "--out-dir", "d", "--render-batch", "SCAFF-1", "--prose-file", pr, cwd=tmp)
    check("E6 fresh prose via --prose-file clears STALE", "VALIDATED" in out, out[:300])

    # PLAN_FAILED guard
    pf = os.path.join(tmp, "pf.jsonl"); write_jsonl(pf, [{"chunk_type": "PLAN_FAILED", "data": {"reason": "x", "minimum_hours_needed": 30, "suggestions": []}}])
    before = open(plan).read()
    rc, out = run(plan, "--out-dir", "d", "--apply-stage3", pf, cwd=tmp)
    check("E7 PLAN_FAILED refused and log unchanged", rc == 1 and open(plan).read() == before, out[:200])
    rc, out = run(plan, "--out-dir", "d", cwd=tmp); check("E7 later commands still work", "STRUCTURE VALIDATED" in out, out[:200])

    # null safety
    L = base_plan(); L[3]["data"]["entries"][0]["owns"] = None
    pn = os.path.join(tmp, "null.jsonl"); write_jsonl(pn, L)
    rc, out = run(pn, "--out-dir", "d3", cwd=tmp); check("E8 null list field does not crash", "Traceback" not in out, out[-200:])

    # v10.7 gated rules
    e = ent("FEAT-9", "FEATURE", "BACKEND", "HIGH", "M-R", [], 1, create=["apps/api/x.py"])
    off = V.PlanComputer.compute_required_q_rules(e, {})
    on = V.PlanComputer.compute_required_q_rules(e, {"sqlite_present": True, "async_jobs_present": True, "external_io_present": True})
    check("Q9-Q12 are off by default", not any(q in off for q in ("Q9", "Q10", "Q11", "Q12")), str(off))
    check("Q10/Q11/Q12 required when flags are true", all(q in on for q in ("Q10", "Q11", "Q12")), str(on))
    ui = ent("FEAT-8", "FEATURE", "FRONTEND", "UI", "M-F", [], 1, create=["apps/web/a.ts"])
    check("E3 ui_ticket is file-aware", not V.PlanComputer.is_ui_ticket(ui, {"ui_present": True}) and
          V.PlanComputer.is_ui_ticket(dict(ui, create=["apps/web/a.tsx"]), {"ui_present": True}))
    # ---------- v10.8 UI depth ----------
    def plan_with(name, **kw):
        p = os.path.join(tmp, name); write_jsonl(p, base_plan(**kw)); return p
    rc, out = run(plan_with("a.jsonl", ux=False), "--out-dir", "e1", cwd=tmp); check("S22 missing ux_ledger rejected", "S22" in out, out[:200])
    bad = {"notes_view": dict(LEDGER["notes_view"], states=["loading", "empty"])}
    rc, out = run(plan_with("b.jsonl", ledger=bad), "--out-dir", "e2", cwd=tmp); check("S22 ledger without error state rejected", "S22" in out and "error" in out, out[:300])
    thin = {"notes_view": {"states": ["loading", "empty", "error"]}}
    rc, out = run(plan_with("c.jsonl", ledger=thin), "--out-dir", "e3", cwd=tmp); check("S22 ledger missing interactions/a11y/etc rejected", "S22" in out and "interactions" in out, out[:300])
    tk = {k: dict(v) for k, v in TOKENS.items()}; tk.pop("shadow")
    rc, out = run(plan_with("d.jsonl", tokens=tk), "--out-dir", "e4", cwd=tmp); check("S24 missing shadow/spacing-style tokens rejected", "S24" in out and "shadow.md" in out, out[:300])
    rc, out = run(plan_with("e.jsonl", map_search=False), "--out-dir", "e5", cwd=tmp); check("S23 companion not mapped to a ticket rejected", "S23" in out, out[:300])
    rc, out = run(plan_with("f.jsonl", companions=False), "--out-dir", "e6", cwd=tmp); check("S23 too few companions (min 2) rejected", "S23" in out, out[:300])
    L = base_plan(); L[0]["data"]["companions"]["MADE_UP"] = "x"
    pu = os.path.join(tmp, "g.jsonl"); write_jsonl(pu, L)
    rc, out = run(pu, "--out-dir", "e7", cwd=tmp); check("S23 companion outside catalog rejected", "S23" in out and "MADE_UP" in out, out[:300])

    SK = "Create the page and tests after reading docs/SHARED_CONTRACTS.json version v1.0 or later for endpoints E1 and E2 and entities Note, NoteCreate, Health. " + TOOLS
    SK_MAPS = ["W1", "J1", "Q1", "Q2", "Q4", "Q5", "Q6", "Q7", "TOASTS"]
    write_jsonl(pr, [prose("SKEL-1", SK, SK_MAPS, vp="Use color.primary and radius.md via the theme config for a clean layout with a primary action button.")])
    rc, out = run(plan, "--out-dir", "d", "--render-batch", "SKEL-1", "--prose-file", pr, cwd=tmp)
    check("P06 v0_prompt without a screen/companion name rejected", "P06" in out and "ux_ledger screen" in out, out[:300])
    write_jsonl(pr, [prose("SKEL-1", SK, SK_MAPS, vp="The notes view lists notes as cards using color.primary and radius.md. The add note action opens an inline form and toasts confirm every save.")])
    rc, out = run(plan, "--out-dir", "d", "--render-batch", "SKEL-1", "--prose-file", pr, cwd=tmp)
    check("P06 screen-aware v0_prompt accepted; box gets UI QUALITY BASELINE, UX LEDGER and companion text",
          "VALIDATED" in out and "UI QUALITY BASELINE" in out and "UX LEDGER" in out and "Companion feature" in out, out[:300])
    write_jsonl(pr, [prose("SKEL-1", SK, [m for m in SK_MAPS if m != "TOASTS"], vp="The notes view uses color.primary.")])
    rc, out = run(plan, "--out-dir", "d", "--render-batch", "SKEL-1", "--prose-file", pr, cwd=tmp)
    check("P03 companion must be covered in maps_to", "P03" in out and "TOASTS" in out, out[:300])

    IG = "Create the master README after reading docs/SHARED_CONTRACTS.json version v1.0 or later. " + TOOLS
    write_jsonl(pr, [prose("INTEG-1", IG, ["Q8"])])
    rc, out = run(plan, "--out-dir", "d", "--render-batch", "INTEG-1", "--prose-file", pr, cwd=tmp)
    check("P10 INTEGRATION without UI scan/lint rejected", "P10" in out, out[:300])
    write_jsonl(pr, [prose("INTEG-1", IG, ["Q8"], vc=["npx eslint . && grep -rn 'style=' apps/web/src"])])
    rc, out = run(plan, "--out-dir", "d", "--render-batch", "INTEG-1", "--prose-file", pr, cwd=tmp)
    check("P10 INTEGRATION with scan/lint accepted", "VALIDATED" in out, out[:300])
finally:
    shutil.rmtree(tmp, ignore_errors=True)

print(f"\n{sum(results)}/{len(results)} checks passed")
sys.exit(0 if all(results) else 1)

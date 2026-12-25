"""Score one complete run from stdin. Never publish completion text or credentials."""
from pathlib import Path
import hashlib
import json
import statistics
import sys

ARMS = "ABCDEF"
METER = ("chat","rerank","input_chars","output_chars","prompt_tokens","completion_tokens","usage_reported","service_ms")

def require(ok, why):
    if not ok:
        raise ValueError(why)

def score(lines, *, community=False):
    arms = "ABCDEFG" if community else ARMS
    report=[json.loads(line.split("E37 ",1)[1]) for line in lines if "E37 {" in line]
    require(len(report)>=4,"missing records")
    meta, end = report[0],report[-1]
    require(meta["type"]=="start" and end["type"]=="end","incomplete run")
    n=meta["count"]
    limits={36:400,120:1300} if community else {12:130,120:1200}
    require(n in limits and meta["limit"]==limits[n],"unexpected budget")
    base=Path(__file__).resolve().parent
    raw=((base.parent/"v3.7.2" if community else base)/"field.json").read_bytes()
    require(hashlib.sha256(raw).hexdigest()==meta["fixture"],"changed fixture")
    cases=json.loads(raw)["questions"][:n]
    kinds={q["id"]:q["kind"] for q in cases}
    cross=[q["id"] for q in cases if q["kind"] in ("link","decision")]
    phases={r["type"]:r for r in report if r["type"] in ("ingest","maintenance")}
    rows=[r for r in report if r["type"]=="row"]
    require(len(rows)==n*len(arms) and len(phases)==2 and len(report)==len(rows)+4,"missing or extra events")
    require({(r["arm"],r["id"]) for r in rows}=={(a,q) for q in kinds for a in arms},"missing or duplicate pair")
    require(all(kinds[r["id"]]==r["kind"] for r in rows),"stratum changed")
    live=meta["live"]
    attempts=sum(r["meter"]["chat"]+r["meter"]["rerank"] for r in rows)+sum(p["wiki_meter"]["chat"] for p in phases.values())
    probe=end.get("probe",{})
    if probe.get("chat"):
        probe["input_chars"] = None  # The ledger never retains the request body.
    attempts+=probe.get("chat",0)
    require(attempts==end["attempts"]<=meta["limit"],"attempt mismatch")
    require(live or attempts==0,"unexpected network request")
    summary={**meta,"attempts":attempts,"earlier_schema_probe":probe,"arms":{},"provider_billed_cost":None}
    by_arm={}
    for a in arms:
        arm=by_arm[a]={r["id"]:r for r in rows if r["arm"]==a}
        hits={k:(r["result"] or {}) for k,r in arm.items()}
        require(all(len(h.get("sources",[]))<=5 for h in hits.values()),"excess context")
        if community:
            for question in cases:
                result=hits[question["id"]]
                if not result:continue
                ids=result["sources"]
                require(len(set(ids))==len(ids) and all(type(i) is int and 0<=i<n for i in ids),"invalid document IDs")
                expected={question["group"]*6+i for i in question["refs"]}
                require((expected<=set(ids))==result["retrieved"],"incorrect coverage")
                if result.get("lookup"):
                    require(a=="G" and 0<=result["lookup"]["searches"]<=2,"invalid lookup")
        meters={k:sum(r["meter"].get(k,0) for r in arm.values()) for k in METER}
        cost={**meters,"calls_per_question":round((meters["chat"]+meters["rerank"])/n,3),
              "median_wall_ms":statistics.median(r["ms"] for r in arm.values())}
        out={"errors":sum(bool(r["error"]) for r in arm.values()),
             "complete_docs":sum(bool(h.get("retrieved")) for h in hits.values()),
             "agent_searches":sum(h.get("agent_searches",0) for h in hits.values()),
             "graph_hits":sum(bool(h.get("via_graph")) for h in hits.values()),
             "wiki_hits":sum(bool(h.get("via_wiki")) for h in hits.values()),
             "qa":cost, "rating":None, "simulated_manual_qa":0}
        if a=="G":
            routes=[r["lookup"] for r in hits.values() if r.get("lookup")]
            out["local"]={"routed":len(routes),"searches":sum(l["searches"] for l in routes),
                "incomplete":sum(l["outcome"]!="complete" for l in routes)}
        for name,p in phases.items():
            total={"index_ms":p["index_ms"],"documents":p["documents"],"reviewed_items":0,"requests":0}
            if a in "DFG":
                total.update(wiki_ms=p["wiki_ms"],wiki_pages=p["wiki_review"],wiki_meter=p["wiki_meter"])
                total["reviewed_items"]+=p["wiki_review"]
                total["requests"]+=p["wiki_meter"]["chat"]
            if a in "EF":
                total.update(graph_ms=p["graph_ms"],facts=p["fact_review"],links=p["identity_review"])
                total["reviewed_items"]+=p["fact_review"]+p["identity_review"]
            out[name]=total
        if live:
            ratings={k:h.get("rating") or {} for k,h in hits.items()}
            out["rating"]={k:sum(int(r.get(k,0)) for r in ratings.values())
                           for k in ["correct","exact_refs","grounded","cited","valid","answer_format"]}
            out["rating"]["grounded_cross"]=sum(bool(ratings[k].get("grounded")) for k in cross)
            out["rating"]["cross_n"]=len(cross)
        else:
            require(all(not h.get("rating") for h in hits.values()),"offline answer score")
        out["strata"]={}
        for kind in sorted(set(kinds.values())):
            kk=[k for k,t in kinds.items() if t==kind]
            out["strata"][kind]={"n":len(kk),"complete_docs":sum(bool(hits[k].get("retrieved")) for k in kk),
            "grounded":sum(bool(ratings[k].get("grounded")) for k in kk) if live else None}
        summary["arms"][a]=out
    if live:
        def success(a,k):
            return bool((((by_arm[a][k]["result"] or {}).get("rating")) or {}).get("grounded"))
        summary["C_vs_E"]={a:sum(success(a,k) and not success(b,k) for k in kinds) for a,b in ["CE","EC"]}
        summary["C_vs_E"]["both"]=sum(success("C",k) and success("E",k) for k in kinds)
    return summary

if __name__=="__main__":
    print(json.dumps(score(sys.stdin,community=sys.argv[1:]==["--community"]),ensure_ascii=False,indent=2))

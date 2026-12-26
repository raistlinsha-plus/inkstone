import { KnowledgeSelect } from "../KnowledgeSelect";
import { useState, useRef, useEffect } from "react";
import {
  ArrowRight,
  ArrowLeft,
  Plus,
  Network,
  MessagesSquare,
} from "lucide-react";
import { translate as t } from "../../i18n";
import {
  aliasList,
  type Entity,
  type Fact,
  typeName,
  fieldName,
  display,
  newId,
  merge,
  recheck,
  separate,
  isLive,
} from "./model";
import { useGraph } from "./context";
import { Evidence } from "./Review";
import Manual from "./Manual";

function EditEntity({ entity, done }: { entity?: Entity; done: () => void }) {
  const { g, change, jump } = useGraph();
  const [name, setName] = useState(entity?.name ?? ""),
    [kind, pick] = useState(entity?.kind || g.schema.types[0]);
  const [aliases, setAliases] = useState(entity?.aliases.join("、") ?? "");
  const names = aliasList(
    [
      ...aliases.split(/[,\n、，]/).map((a) => a.trim()),
      ...(entity && name.trim() !== entity.name ? [entity.name] : []),
    ],
    name,
  );
  const used = entity ? g.facts.filter((f) => f.object === entity.id) : [];
  const missing = used.find(
    (f) =>
      ![...names, name.trim()].some(
        (a) =>
          !!a &&
          f.quote
            .replace(/\s/g, "")
            .toLowerCase()
            .includes(a.replace(/\s/g, "").toLowerCase()),
      ),
  );
  const edited =
    entity &&
    (name.trim() !== entity.name ||
      JSON.stringify(entity.aliases) !== JSON.stringify(names));
  function apply() {
    const id = entity?.id ?? newId(),
      e = { id, kind, name: name.trim(), aliases: names };
    change({
      ...g,
      facts: edited
        ? g.facts.map((f) =>
            f.subject === id || f.object === id ? recheck(f) : f,
          )
        : g.facts,
      entities: entity
        ? g.entities.map((x) => (x.id === id ? e : x))
        : [...g.entities, e],
    });
    done();
    jump(id);
  }
  return (
    <div className="kg-stack kg-paper">
      <h3>
        {entity ? t("编辑主体", "Edit entity") : t("新建主体", "New entity")}
      </h3>
      <label>
        {t("主体类型", "Entity type")}
        <KnowledgeSelect
          disabled={!!entity}
          value={kind}
          onChange={(e) => pick(e.target.value)}
        >
          {g.schema.types.map((k) => (
            <option key={k} value={k}>
              {typeName(k)}
            </option>
          ))}
        </KnowledgeSelect>
      </label>
      <label>
        {t("主体名称", "Entity name")}
        <input
          maxLength={128}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <label>
        {t("别名（逗号分隔）", "Aliases (comma separated)")}
        <input value={aliases} onChange={(e) => setAliases(e.target.value)} />
      </label>
      {entity && entity.name !== name.trim() && (
        <small>
          {t("原名称会保留为别名。", "The original name stays as an alias.")}
        </small>
      )}
      {edited && (
        <small>
          {t(
            "修改名称或别名会将相关的已确认和历史事实转回待核对。",
            "Changing a name or alias sends related confirmed and historical facts back to review.",
          )}
        </small>
      )}
      {missing && (
        <small>
          {t("保留来源中出现的称呼。", "Keep a name from this source.")} ·{" "}
          {missing.quote}
        </small>
      )}
      {g.entities.some(
        (e) => e.id !== entity?.id && e.name === name.trim(),
      ) && (
        <small>
          {t(
            "已存在同名主体，仍将分开保留。",
            "Another entity shares this name. They will stay separate.",
          )}
        </small>
      )}
      <div className="kg-line">
        <button
          type="button"
          className="kg-primary"
          disabled={
            !name.trim() ||
            !!missing ||
            names.length > 100 ||
            names.some((a) => a.length > 256)
          }
          onClick={apply}
        >
          {entity
            ? t("应用修改", "Apply changes")
            : t("创建主体", "Create entity")}
        </button>
        <button type="button" onClick={done}>
          {t("取消", "Cancel")}
        </button>
        {entity &&
          !g.facts.some(
            (f) => f.subject === entity.id || f.object === entity.id,
          ) && (
            <button
              onClick={() => {
                change({
                  ...g,
                  entities: g.entities.filter((e) => e.id !== entity.id),
                });
                done();
              }}
              type="button"
            >
              {t("移除主体", "Remove entity")}
            </button>
          )}
      </div>
    </div>
  );
}
function Resolve({ e, done }: { e: Entity; done: () => void }) {
  const { g, entities, fields, change, jump } = useGraph();
  const [id, setId] = useState(""),
    [message, error] = useState("");
  const [split, mode] = useState(false),
    [ids, select] = useState(new Set<string>()),
    [name, fill] = useState("");
  const rows = g.facts.filter((f) => f.subject === e.id || f.object === e.id);
  const target = entities.get(id);
  function apply() {
    if (!split && target) {
      try {
        change(
          merge(g, e.id, target.id, true),
          t(
            "主体已合并，冲突项请到核对页确认。",
            "Merged. Resolve any conflicting values in Review.",
          ),
        );
        done();
        jump(target.id);
      } catch (err) {
        error(String(err));
      }
    }
    if (split) {
      const moved = {
        ...e,
        id: newId(),
        name: name.trim(),
        aliases:
          name.trim() === e.name
            ? e.aliases
            : aliasList([e.name, ...e.aliases], name),
      };
      change({
        ...separate(g, e.id, moved.id),
        entities: [...g.entities, moved],
        facts: g.facts.map((f) =>
          ids.has(f.id)
            ? {
                ...recheck(f),
                subject: f.subject === e.id ? moved.id : f.subject,
                object: f.object === e.id ? moved.id : f.object,
              }
            : f.subject === e.id || f.object === e.id
              ? recheck(f)
              : f,
        ),
      });
      done();
      jump(moved.id);
    }
  }
  return (
    <section className="kg-paper kg-stack">
      <div className="kg-line">
        <button
          type="button"
          aria-pressed={!split}
          onClick={() => {
            mode(false);
            error("");
          }}
        >
          {t("合并同类主体", "Merge")}
        </button>
        <button
          type="button"
          aria-pressed={split}
          onClick={() => {
            mode(true);
            error("");
          }}
        >
          {t("拆分事实", "Split")}
        </button>
      </div>
      {split ? (
        <>
          <label>
            {t("新主体名称", "New entity name")}
            <input
              maxLength={128}
              value={name}
              onChange={(ev) => fill(ev.target.value)}
            />
          </label>
          <p>
            {t(
              "选择要移到新主体的事实。保留原称呼作为别名。",
              "Choose facts to move. The original name is retained as an alias.",
            )}
          </p>
          <div className="kg-scroll">
            {rows.map((f) => (
              <label key={f.id} className="kg-doc">
                <input
                  type="checkbox"
                  checked={ids.has(f.id)}
                  onChange={(ev) => {
                    const next = new Set(ids);
                    if (ev.target.checked) next.add(f.id);
                    else next.delete(f.id);
                    select(next);
                  }}
                />
                {fieldName(fields.get(f.predicate))} · {f.quote}
              </label>
            ))}
          </div>
        </>
      ) : (
        <>
          <label>
            {t("将当前主体并入", "Merge current entity into")}
            <KnowledgeSelect
              value={id}
              onChange={(ev) => {
                setId(ev.target.value);
                error("");
              }}
            >
              <option value="">
                {t("选择保留的主体", "Keep this entity")}
              </option>
              {g.entities
                .filter((v) => v.kind === e.kind && v.id !== e.id)
                .map((v) => (
                  <option key={v.id} value={v.id}>
                    {display(v)}
                  </option>
                ))}
            </KnowledgeSelect>
          </label>
          {target && (
            <>
              <strong>
                {display(e)} → {display(target)}
              </strong>
              <p>
                {t(
                  "请对照两侧原句。同名可能是不同主体。",
                  "Compare both sources. Identical names may refer to different entities.",
                )}
              </p>
              {[e, target].map((node) => (
                <div key={node.id}>
                  <small>{display(node)}</small>
                  {g.facts
                    .filter(
                      (f) => f.subject === node.id || f.object === node.id,
                    )
                    .slice(0, 3)
                    .map((f) => (
                      <blockquote key={f.id}>{f.quote}</blockquote>
                    ))}
                </div>
              ))}
            </>
          )}
        </>
      )}
      <small>
        {split
          ? t(
              "拆分会将双方已确认和历史事实转回待核对，两个主体将记为不同。保存前可撤销。",
              "Splitting sends both entities’ confirmed and historical facts back to review and marks them distinct. Undo before saving.",
            )
          : t(
              "请确认两者是同一主体。合并保留原裁决，冲突值需单独核对。保存前可撤销。",
              "Verify these are the same entity. Existing decisions carry over. Review conflicting values separately. Undo before saving.",
            )}{" "}
        · {split ? ids.size : rows.length}
      </small>
      {message && <div role="alert">{message}</div>}
      <div className="kg-line">
        <button
          type="button"
          className="kg-primary"
          disabled={split ? !name.trim() || !ids.size : !target}
          onClick={apply}
        >
          {split
            ? t("确认拆分", "Confirm split")
            : t("确认合并", "Confirm merge")}
        </button>
        <button type="button" onClick={done}>
          {t("取消", "Cancel")}
        </button>
      </div>
    </section>
  );
}

type Trail = {current:{from:string;to:string;edge:string}[]; restore?:string};
function Neighbors({ e, edges, trail }: { e: Entity; edges: Fact[]; trail:Trail }) {
  const { fields, entities, jump, conflicts } = useGraph();
  const [preview, inspect] = useState(trail.restore || ""),
    [limit, show] = useState(Math.max(12,edges.findIndex(edge=>edge.id===trail.restore)+1));
  const selected = useRef<HTMLButtonElement>(null);
  const previous = trail.current.at(-1);
  useEffect(()=>{
    if(trail.restore){ selected.current?.focus(); delete trail.restore; }
  }, [trail]);
  return (
    <section className="kg-stack">
      <div className="kg-line">
        {previous?.to===e.id && <button type="button" onClick={()=>{
          trail.current.pop(); trail.restore=previous.edge; jump(previous.from);
        }}>{t("返回 ","Back to ")}{entities.get(previous.from)?.name}</button>}
        <Network />
        <strong>
          {t("关系路径", "Connections")} · {edges.length}
        </strong>
        <small>
          {t(
            "选择关系看依据，选择另一端继续探索。虚线需核对。",
            "Select a relation for evidence or an entity to continue. Dashes indicate review.",
          )}
        </small>
      </div>
      <div className="kg-map">
        <div className="kg-center">
          <small>{typeName(e.kind)}</small>
          <strong>{e.name}</strong>
        </div>
        <div>
          {edges.slice(0, limit).map((f) => {
            const reverse = f.object === e.id,
              other = entities.get(reverse ? f.subject : f.object),
              pending = f.status === "pending" || conflicts.has(f.id);
            const field = fields.get(f.predicate);
            return (
              <div
                key={f.id}
                className={"kg-branch" + (pending ? " kg-pending" : "")}
              >
                <button
                  type="button"
                  className="kg-edge"
                  ref={preview===f.id ? selected : undefined}
                  aria-expanded={preview === f.id}
                  aria-controls={preview===f.id ? "relation-"+f.id : undefined}
                  aria-label={[reverse?other?.name:e.name,fieldName(field),reverse?e.name:other?.name,pending?t("待核","Review"):"",f.date].filter(Boolean).join(" → ")}
                  onClick={() => inspect(f.id === preview ? "" : f.id)}
                >
                  {reverse && <ArrowLeft />}
                  {fieldName(field)}
                  {!reverse && <ArrowRight />}
                  {pending && <small>{t("待核", "Review")}</small>}
                  {f.date && <small>{f.date}</small>}
                </button>
                {other && (
                  <button
                    className="kg-node"
                    type="button"
                    onClick={() => {
                      trail.current=[...trail.current.slice(-19),{from:e.id,to:other.id,edge:f.id}];
                      jump(other.id);
                    }}
                  >
                    <small>{typeName(other.kind)}</small>
                    {other.name}
                  </button>
                )}
                {preview===f.id && <div id={"relation-"+f.id} style={{gridColumn:"1 / -1",minWidth:0}}><Evidence f={f} actions /></div>}
              </div>
            );
          })}
        </div>
      </div>
      {edges.length > limit && (
        <button type="button" onClick={() => show(limit + 12)}>
          {t("更多关系", "More connections")}
        </button>
      )}
    </section>
  );
}
export default function Explore({ focus,trail }: { focus: string;trail:Trail }) {
  const { g, jump, go, askAbout, fields } = useGraph();
  const [query, search] = useState(""),
    [filter, pick] = useState("");
  const [limit, show] = useState(60),
    [factLimit, more] = useState(24);
  const [panel, edit] = useState<"" | "create" | "edit" | "resolve" | "manual">(
    "",
  );
  const done = () => edit("");
  const list = g.entities.filter(
    (e) =>
      (!filter || e.kind === filter) &&
      [e.name, ...e.aliases, e.id]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  const e = list.find((e) => e.id === focus) ?? list[0];
  const facts = e
    ? g.facts.filter((f) => f.subject === e.id || f.object === e.id)
    : [];
  const promptField = facts.find(
    (f) =>
      f.subject === e?.id &&
      f.status === "accepted" &&
      !f.date &&
      !fields.get(f.predicate)?.identity &&
      f.predicate !== "code",
  );
  const prompt = promptField ? fields.get(promptField.predicate) : undefined;
  const edges = facts.filter((f) => f.object && isLive(f));
  return (
    <div className="kg-wrap kg-split">
      <section className="kg-select">
        <div className="kg-line">
          <h3>{t("主体", "Entities")}</h3>
          <button
            type="button"
            className="kg-right"
            onClick={() => edit("create")}
          >
            <Plus />
            {t("新建主体", "New entity")}
          </button>
        </div>
        <input
          type="search"
          value={query}
          placeholder={t("名称、别名、ID", "Name, alias or ID")}
          aria-label={t("搜索主体", "Find an entity")}
          onChange={(ev) => {
            search(ev.target.value);
            done();
            show(60);
          }}
        />
        <KnowledgeSelect
          aria-label={t("按类型筛选", "Filter by type")}
          value={filter}
          onChange={(ev) => {
            pick(ev.target.value);
            done();
            show(60);
          }}
        >
          <option value="">{t("全部类型", "All types")}</option>
          {g.schema.types.map((k) => (
            <option key={k} value={k}>
              {typeName(k)}
            </option>
          ))}
        </KnowledgeSelect>
        <div className="kg-scroll">
          {list.slice(0, limit).map((v) => (
            <button
              key={v.id}
              type="button"
              className="kg-entry"
              aria-pressed={e?.id === v.id}
              onClick={() => {
                done();
                jump(v.id);
              }}
            >
              <span>{v.name}</span>
              <small className="kg-right">
                {typeName(v.kind)} · {v.id.slice(-6)}
              </small>
            </button>
          ))}
          {list.length > limit && (
            <button type="button" onClick={() => show(limit + 60)}>
              {t("更多主体", "More entities")}
            </button>
          )}
        </div>
      </section>
      <div className="kg-stack" key={e?.id}>
        {panel === "create" ? (
          <EditEntity done={done} />
        ) : !e ? (
          <section className="kg-paper kg-stack">
            <h3>
              {g.entities.length
                ? t("没有匹配的主体", "No matching entities")
                : t("从一篇笔记开始", "Start with one note")}
            </h3>
            <button type="button" onClick={() => go("sources")}>
              {t("提取资料", "Extract notes")}
            </button>
          </section>
        ) : (
          <>
            <div className="kg-line">
              <h3>{e.name}</h3>
              <small>
                {typeName(e.kind)} · {e.id.slice(-6)}
              </small>
            </div>
            {e.aliases.length > 0 && (
              <p>
                {t("别名", "Aliases")} · {e.aliases.join(" / ")}
              </p>
            )}
            <div className="kg-line">
              <button
                type="button"
                className="kg-primary"
                onClick={() => edit("manual")}
              >
                <Plus />
                {t("添加事实", "Add fact")}
              </button>
              <button
                type="button"
                onClick={() =>
                  askAbout(
                    prompt
                      ? t(
                          e.name + "的" + prompt.name + "是什么？",
                          "What is the " +
                            fieldName(prompt) +
                            " of " +
                            e.name +
                            "?",
                        )
                      : e.name,
                  )
                }
              >
                <MessagesSquare />
                {t("问这个主体", "Ask about this entity")}
              </button>
              <button type="button" onClick={() => edit("edit")}>
                {t("编辑主体", "Edit entity")}
              </button>
              <button type="button" onClick={() => edit("resolve")}>
                {t("合并或拆分", "Merge or split")}
              </button>
            </div>
            {panel === "manual" && <Manual subject={e} done={done} />}
            {panel === "edit" && <EditEntity entity={e} done={done} />}
            {panel === "resolve" && <Resolve e={e} done={done} />}
            {!panel && !!edges.length && <Neighbors e={e} edges={edges} trail={trail} />}
            <h3>
              {t("事实与出处", "Facts and sources")} · {facts.length}
            </h3>
            {facts.slice(0, factLimit).map((f) => (
              <Evidence key={f.id} f={f} actions />
            ))}
            {facts.length > factLimit && (
              <button type="button" onClick={() => more(factLimit + 24)}>
                {t("更多事实", "More facts")}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

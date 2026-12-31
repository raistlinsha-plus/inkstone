import { useMemo, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight, Search } from "lucide-react";
import { type CatalogModel } from "./modelCatalog";
import { familyOf, searchKey } from "./modelLibrary";
import { translate as t } from "./i18n";

export default function StoredModels({
  models,
  children,
}: {
  models: CatalogModel[];
  children: (m: CatalogModel) => ReactNode;
}) {
  const [filter, setFilter] = useState("");
  const [limit, setLimit] = useState(40);
  const [collapsed, hide] = useState(() => new Set<string>());
  const groups = useMemo(() => {
    const map = new Map<string, CatalogModel[]>();
    const query = searchKey(filter);
    for (const model of models) {
      const family = familyOf(model.id);
      if (query && !searchKey(family + " " + model.id).includes(query))
        continue;
      const group = map.get(family);
      if (group) group.push(model);
      else map.set(family, [model]);
    }
    return Array.from(map);
  }, [models, filter]);
  if (!models.length)
    return (
      <p className="mc-empty">
        {t(
          "获取服务商目录，或手动输入完整模型 ID。",
          "Fetch this provider’s directory or enter an exact model ID.",
        )}
      </p>
    );
  let remaining = limit,
    more = false;
  return (
    <div className="mc-stored">
      {(models.length > 5 || !!filter) && (
        <label className="mc-find">
          <Search size={14} />
          <input
            type="search"
            placeholder={t("查找已添加的模型", "Search added models")}
            aria-label={t("查找已添加的模型", "Search added models")}
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              setLimit(40);
              hide(new Set());
            }}
          />
        </label>
      )}
      {!groups.length && (
        <p className="mc-empty">{t("没有匹配的模型", "No matching models")}</p>
      )}
      {groups.map(([family, items]) => {
        if (remaining <= 0) {
          more = true;
          return null;
        }
        const closed = collapsed.has(family);
        const part = closed ? [] : items.slice(0, remaining);
        if (!closed && part.length < items.length) more = true;
        remaining -= closed ? 1 : part.length;
        return (
          <section className="mc-stored-group" key={family}>
            <button
              type="button"
              aria-expanded={!closed}
              onClick={() =>
                hide((prev) => {
                  const next = new Set(prev);
                  if (closed) next.delete(family);
                  else next.add(family);
                  return next;
                })
              }
            >
              {closed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
              {family}
              <small>{items.length}</small>
            </button>
            {part.map(children)}
          </section>
        );
      })}
      {more && (
        <button
          type="button"
          className="button small"
          onClick={() => setLimit((n) => n + 80)}
        >
          {t("显示更多", "Show more")}
        </button>
      )}
    </div>
  );
}

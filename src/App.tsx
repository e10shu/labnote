import { useEffect, useMemo, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import {
  appPaths,
  attachmentDataUrl,
  createBackup,
  createExperiment,
  createFolder,
  createChemical,
  deleteAttachment,
  deleteChemical,
  deleteExperiment,
  deleteFolder,
  importAttachment,
  listBackups,
  listChemicals,
  listExperiments,
  listFolders,
  loadExperiment,
  moveExperimentToFolder,
  productLibrary,
  renameFolder,
  saveExperiment,
  taskLibrary,
  updateAttachmentNote,
  updateChemical
} from "./api";
import type {
  AppPaths,
  Attachment,
  AttachmentKind,
  BackupInfo,
  Chemical,
  Experiment,
  ExperimentSummary,
  LabFolder,
  Product,
  ProductLibraryItem,
  ProductType,
  Reagent,
  Task,
  TaskLibraryItem,
  TaskStatus,
  ViewMode
} from "./types";
import {
  ATTACHMENT_KIND_LABEL,
  PRODUCT_TYPE_LABEL,
  TASK_STATUS_LABEL
} from "./types";

const uuid = () => crypto.randomUUID();

const today = () => new Date().toISOString().slice(0, 10);

const emptyReagent = (position: number): Reagent => ({
  id: uuid(),
  name: "",
  mol_weight: null,
  amount: "",
  amount_unit: "mg",
  mmol: null,
  equiv: null,
  purity: "",
  note: "",
  position
});

const emptyTask = (position: number): Task => ({
  id: uuid(),
  title: "",
  status: "todo",
  due_date: "",
  related_product_label: "",
  note: "",
  position
});

const typePrefix: Record<ProductType, string> = {
  main: "P",
  byproduct: "BP",
  starting_material: "SM",
  intermediate: "INT",
  impurity: "IMP",
  other: "X"
};

function nextProductLabel(products: Product[], productType: ProductType) {
  const prefix = typePrefix[productType];
  const used = products
    .map((p) => p.label)
    .filter((label) => label.startsWith(`${prefix}-`))
    .map((label) => Number(label.split("-")[1]))
    .filter((n) => Number.isFinite(n));
  const next = used.length ? Math.max(...used) + 1 : 1;
  return `${prefix}-${String(next).padStart(2, "0")}`;
}

function emptyProduct(products: Product[], product_type: ProductType = "main"): Product {
  return {
    id: uuid(),
    label: nextProductLabel(products, product_type),
    compound_no: "",
    name: "",
    product_type,
    formula: "",
    mol_weight: null,
    isolated_amount: "",
    isolated_yield: null,
    nmr_yield: null,
    memo: "",
    position: products.length
  };
}

function toNumberOrNull(value: string): number | null {
  if (value.trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function numberInputValue(value: number | null) {
  return value === null || value === undefined ? "" : String(value);
}

const REAGENT_AMOUNT_UNITS = ["mg", "g", "mL", "uL", "mmol", "滴", "その他"] as const;

function roundSmart(value: number) {
  if (!Number.isFinite(value)) return null;
  if (value === 0) return 0;
  if (Math.abs(value) >= 10) return Math.round(value * 100) / 100;
  if (Math.abs(value) >= 1) return Math.round(value * 1000) / 1000;
  return Math.round(value * 10000) / 10000;
}

function calculateMmolFromMg(amount: string, amountUnit: string, molWeight: number | null): number | null {
  if (amountUnit !== "mg") return null;
  if (!molWeight || molWeight <= 0) return null;

  const value = Number(amount);
  if (!Number.isFinite(value) || value <= 0) return null;

  const grams = value / 1000;
  return roundSmart((grams / molWeight) * 1000);
}

function recalcReagents(rows: Reagent[]) {
  const withMmol = rows.map((row) => {
    const mmol = calculateMmolFromMg(row.amount, row.amount_unit || "mg", row.mol_weight);
    return {
      ...row,
      amount_unit: row.amount_unit || "mg",
      mmol,
      equiv: mmol === null ? null : row.equiv
    };
  });

  const referenceIndex = withMmol.findIndex((row) => row.equiv === 1 && row.mmol !== null && row.mmol > 0);
  const fallbackIndex = withMmol.findIndex((row) => row.mmol !== null && row.mmol > 0);
  const baseIndex = referenceIndex >= 0 ? referenceIndex : fallbackIndex;

  if (baseIndex < 0) return withMmol.map((row) => ({ ...row, equiv: null }));

  const baseMmol = withMmol[baseIndex].mmol;
  if (!baseMmol || baseMmol <= 0) return withMmol.map((row) => ({ ...row, equiv: null }));

  return withMmol.map((row, index) => {
    if (row.mmol === null || row.mmol <= 0) {
      return { ...row, equiv: null };
    }
    return {
      ...row,
      equiv: index === baseIndex ? 1 : roundSmart(row.mmol / baseMmol)
    };
  });
}

function patchReagentAndRecalc(rows: Reagent[], id: string, patch: Partial<Reagent>) {
  return recalcReagents(updateById(rows, id, patch));
}

function updateById<T extends { id: string }>(rows: T[], id: string, patch: Partial<T>) {
  return rows.map((row) => (row.id === id ? { ...row, ...patch } : row));
}

function downloadText(filename: string, text: string) {
  const blob = new Blob([text], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
}

function monthLabel(dateText: string) {
  if (!dateText || dateText.length < 7) return "日付未設定";
  const [year, month] = dateText.split("-");
  return `${year}年${Number(month)}月`;
}

function primaryTag(summary: ExperimentSummary) {
  return summary.tag_names[0] || "タグなし";
}


function useAttachmentPreviews(attachments: Attachment[]) {
  const [previews, setPreviews] = useState<Record<string, string>>({});

  useEffect(() => {
    let cancelled = false;
    async function load() {
      const next: Record<string, string> = {};
      for (const att of attachments) {
        if (!["reaction_photo", "nmr", "structure", "tlc"].includes(att.kind)) continue;
        try {
          next[att.id] = await attachmentDataUrl(att.id);
        } catch {
          // 画像でない添付、またはファイル移動済みの場合はプレビューしない
        }
      }
      if (!cancelled) setPreviews(next);
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [attachments.map((a) => a.id).join("|")]);

  return previews;
}



function escapeHtml(value: string | number | null | undefined) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function formatNullable(value: string | number | null | undefined, fallback = "—") {
  if (value === null || value === undefined || value === "") return fallback;
  return String(value);
}

function buildExperimentReportHtml(experiment: Experiment) {
  const tags = experiment.tags.length > 0 ? experiment.tags.map((tag) => `#${escapeHtml(tag)}`).join(" ") : "—";

  const reagentRows = experiment.reagents.map((r) => `
    <tr>
      <td>${escapeHtml(r.name)}</td>
      <td>${escapeHtml(formatNullable(r.mol_weight))}</td>
      <td>${escapeHtml(r.amount)} ${escapeHtml(r.amount_unit || "")}</td>
      <td>${escapeHtml(formatNullable(r.mmol))}</td>
      <td>${escapeHtml(formatNullable(r.equiv))}</td>
      <td>${escapeHtml(r.purity)}</td>
      <td>${escapeHtml(r.note)}</td>
    </tr>
  `).join("");

  const productRows = experiment.products.map((p) => `
    <tr>
      <td>${escapeHtml(p.label)}</td>
      <td>${escapeHtml(p.compound_no)}</td>
      <td>${escapeHtml(p.name)}</td>
      <td>${escapeHtml(PRODUCT_TYPE_LABEL[p.product_type])}</td>
      <td>${escapeHtml(p.formula)}</td>
      <td>${escapeHtml(formatNullable(p.mol_weight))}</td>
      <td>${escapeHtml(p.isolated_amount)}</td>
      <td>${escapeHtml(formatNullable(p.isolated_yield))}</td>
      <td>${escapeHtml(formatNullable(p.nmr_yield))}</td>
      <td>${escapeHtml(p.memo)}</td>
    </tr>
  `).join("");

  const taskRows = experiment.tasks.map((t) => `
    <tr>
      <td>${escapeHtml(TASK_STATUS_LABEL[t.status])}</td>
      <td>${escapeHtml(t.title)}</td>
      <td>${escapeHtml(t.due_date || "—")}</td>
      <td>${escapeHtml(t.related_product_label || "—")}</td>
      <td>${escapeHtml(t.note)}</td>
    </tr>
  `).join("");

  const attachmentRows = experiment.attachments.map((a) => `
    <tr>
      <td>${escapeHtml(ATTACHMENT_KIND_LABEL[a.kind])}</td>
      <td>${escapeHtml(a.product_label || "実験全体")}</td>
      <td>${escapeHtml(a.file_name)}</td>
      <td>${escapeHtml(a.note)}</td>
    </tr>
  `).join("");

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>${escapeHtml(experiment.title || "LabNote Report")}</title>
<style>
  @page { size: A4; margin: 16mm; }
  body { font-family: "Yu Gothic", "Meiryo", Arial, sans-serif; color: #111827; line-height: 1.55; }
  h1 { font-size: 22px; margin: 0 0 6px; }
  h2 { font-size: 15px; margin: 22px 0 8px; border-bottom: 2px solid #dbeafe; padding-bottom: 4px; }
  .meta { color: #475569; font-size: 12px; margin-bottom: 14px; }
  .summary { display: grid; grid-template-columns: 30mm 1fr 30mm 1fr; gap: 6px 10px; font-size: 12px; border: 1px solid #e5e7eb; border-radius: 8px; padding: 10px; }
  .summary b { color: #334155; }
  table { width: 100%; border-collapse: collapse; font-size: 10.5px; margin-top: 8px; }
  th, td { border: 1px solid #e5e7eb; padding: 5px 6px; vertical-align: top; }
  th { background: #f8fafc; text-align: left; color: #334155; }
  .memo { white-space: pre-wrap; border: 1px solid #e5e7eb; border-radius: 8px; padding: 10px; min-height: 40px; font-size: 12px; }
  .empty { color: #94a3b8; font-size: 12px; }
</style>
</head>
<body>
  <h1>${escapeHtml(experiment.title || "無題の実験")}</h1>
  <div class="meta">LabNote report / ID: ${escapeHtml(experiment.id)} / 作成: ${escapeHtml(experiment.created_at || "—")} / 更新: ${escapeHtml(experiment.updated_at || "—")}</div>

  <div class="summary">
    <b>日付</b><span>${escapeHtml(experiment.date || "—")}</span>
    <b>タグ</b><span>${tags}</span>
    <b>溶媒</b><span>${escapeHtml(experiment.solvent || "—")}</span>
    <b>温度</b><span>${escapeHtml(experiment.temperature || "—")}</span>
    <b>時間</b><span>${escapeHtml(experiment.reaction_time || "—")}</span>
    <b>生成物数</b><span>${experiment.products.length}</span>
  </div>

  <h2>試薬・等量</h2>
  ${experiment.reagents.length ? `<table><thead><tr><th>試薬名</th><th>分子量</th><th>使用量</th><th>mmol</th><th>eq</th><th>純度</th><th>備考</th></tr></thead><tbody>${reagentRows}</tbody></table>` : `<p class="empty">試薬は未登録です。</p>`}

  <h2>生成物</h2>
  ${experiment.products.length ? `<table><thead><tr><th>ラベル</th><th>化合物No.</th><th>名称</th><th>種類</th><th>分子式</th><th>分子量</th><th>単離量</th><th>単離収率%</th><th>NMR収率%</th><th>メモ</th></tr></thead><tbody>${productRows}</tbody></table>` : `<p class="empty">生成物は未登録です。</p>`}

  <h2>タスク</h2>
  ${experiment.tasks.length ? `<table><thead><tr><th>状態</th><th>タスク</th><th>期限</th><th>関連生成物</th><th>メモ</th></tr></thead><tbody>${taskRows}</tbody></table>` : `<p class="empty">タスクは未登録です。</p>`}

  <h2>添付ファイル</h2>
  ${experiment.attachments.length ? `<table><thead><tr><th>種類</th><th>関連</th><th>ファイル名</th><th>メモ</th></tr></thead><tbody>${attachmentRows}</tbody></table>` : `<p class="empty">添付ファイルは未登録です。</p>`}

  <h2>メモ</h2>
  <div class="memo">${escapeHtml(experiment.memo || "")}</div>
</body>
</html>`;
}

function printExperimentPdf(experiment: Experiment) {
  const html = buildExperimentReportHtml(experiment);
  const popup = window.open("", "_blank", "width=980,height=720");
  if (!popup) {
    alert("PDF出力用ウィンドウを開けませんでした。ポップアップ許可を確認してください。");
    return;
  }
  popup.document.open();
  popup.document.write(html);
  popup.document.close();
  popup.focus();
  setTimeout(() => popup.print(), 300);
}

function Sidebar({
  paths,
  summaries,
  activeView,
  setActiveView,
  onCreate,
  collapsed,
  setCollapsed
}: {
  paths: AppPaths | null;
  summaries: ExperimentSummary[];
  activeView: ViewMode;
  setActiveView: (view: ViewMode) => void;
  onCreate: () => void;
  collapsed: boolean;
  setCollapsed: (collapsed: boolean) => void;
}) {
  const allTags = useMemo(() => {
    const tags = new Map<string, number>();
    summaries.forEach((s) => s.tag_names.forEach((tag) => tags.set(tag, (tags.get(tag) ?? 0) + 1)));
    return Array.from(tags.entries()).sort((a, b) => b[1] - a[1]);
  }, [summaries]);

  const navItems: Array<{ view: ViewMode; label: string; icon: string }> = [
    { view: "experiments", label: "実験一覧", icon: "🧪" },
    { view: "products", label: "生成物", icon: "🏷️" },
    { view: "tasks", label: "タスク", icon: "✅" },
    { view: "chemicals", label: "薬品台帳", icon: "🧴" },
    { view: "backup", label: "バックアップ", icon: "🗄️" }
  ];

  return (
    <aside className={`sidebar ${collapsed ? "collapsed" : ""}`}>
      <div className="brand">
        <button
          className={`logo ${collapsed ? "logo-toggle" : ""}`}
          onClick={() => collapsed && setCollapsed(false)}
          title={collapsed ? "サイドバーを展開" : "LabNote"}
          aria-label={collapsed ? "サイドバーを展開" : "LabNote"}
        >
          {collapsed ? <span className="sidebar-chevron">›</span> : "⚗"}
        </button>
        {!collapsed && (
          <>
            <div>
              <h1>LabNote</h1>
              <p>電子実験ノート</p>
            </div>
            <button
              className="sidebar-toggle"
              onClick={() => setCollapsed(true)}
              title="サイドバーを最小化"
              aria-label="サイドバーを最小化"
            >
              <span className="sidebar-chevron">‹</span>
            </button>
          </>
        )}
      </div>

      <button className="primary wide create-button" onClick={onCreate} title="新しい実験">
        <span>＋</span>
        {!collapsed && <b>新しい実験</b>}
      </button>

      <nav className="nav">
        {navItems.map((item) => (
          <button
            key={item.view}
            className={activeView === item.view ? "active" : ""}
            onClick={() => setActiveView(item.view)}
            title={item.label}
          >
            <span className="nav-icon">{item.icon}</span>
            {!collapsed && <span>{item.label}</span>}
          </button>
        ))}
      </nav>

      {!collapsed && (
        <>
          <section className="side-section">
            <h3>ハッシュタグ</h3>
            {allTags.length === 0 && <p className="muted light">タグはまだありません</p>}
            {allTags.slice(0, 12).map(([tag, count]) => (
              <div className="tag-row" key={tag}>
                <span>#{tag}</span>
                <b>{count}</b>
              </div>
            ))}
          </section>

          <section className="side-section small">
            <h3>保存場所</h3>
            <p title={paths?.data_dir ?? ""}>{paths?.data_dir ?? "読み込み中..."}</p>
          </section>
        </>
      )}
    </aside>
  );
}



function ExperimentList({
  summaries,
  folders,
  selectedId,
  search,
  setSearch,
  onSelect,
  onDelete,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onMoveExperiment,
  collapsed,
  setCollapsed
}: {
  summaries: ExperimentSummary[];
  folders: LabFolder[];
  selectedId: string | null;
  search: string;
  setSearch: (s: string) => void;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
  onCreateFolder: () => void;
  onRenameFolder: (folder: LabFolder) => void;
  onDeleteFolder: (folder: LabFolder) => void;
  onMoveExperiment: (experimentId: string, folderId: string) => void;
  collapsed: boolean;
  setCollapsed: (collapsed: boolean) => void;
}) {
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  const filtered = summaries.filter((s) => {
    const q = search.toLowerCase();
    return (
      s.title.toLowerCase().includes(q) ||
      s.id.toLowerCase().includes(q) ||
      s.date.toLowerCase().includes(q) ||
      s.tag_names.join(" ").toLowerCase().includes(q) ||
      s.solvent.toLowerCase().includes(q)
    );
  });

  const folderRows = useMemo(() => {
    const virtualFolders: LabFolder[] = [
      { id: "", name: "未分類", position: -1, created_at: "" },
      ...folders
    ];

    return virtualFolders.map((folder) => {
      const rows = filtered
        .filter((summary) => (summary.folder_id || "") === folder.id)
        .sort((a, b) => `${b.date}${b.updated_at}`.localeCompare(`${a.date}${a.updated_at}`));
      return { folder, rows };
    });
  }, [folders, filtered]);

  function toggleGroup(id: string) {
    setCollapsedGroups((prev) => ({ ...prev, [id || "__uncategorized__"]: !prev[id || "__uncategorized__"] }));
  }

  function isClosed(id: string) {
    return collapsedGroups[id || "__uncategorized__"] ?? false;
  }

  if (collapsed) {
    return (
      <section className="panel list-panel folder-panel collapsed-list-panel">
        <button
          className="experiment-list-expand"
          onClick={() => setCollapsed(false)}
          title="実験一覧を表示"
          aria-label="実験一覧を表示"
        >
          <span>›</span>
          <b>実験一覧</b>
        </button>
      </section>
    );
  }

  return (
    <section className="panel list-panel folder-panel">
      <div className="panel-head folder-head">
        <div>
          <h2>実験一覧</h2>
          <p>{filtered.length}件</p>
        </div>
        <div className="folder-head-actions">
          <input
            className="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="検索"
          />
          <button
            className="list-collapse-button"
            onClick={() => setCollapsed(true)}
            title="実験一覧を最小化"
            aria-label="実験一覧を最小化"
          >
            ‹
          </button>
        </div>
      </div>

      <div className="folder-actions">
        <button className="ghost small-ghost" onClick={onCreateFolder}>＋ フォルダ作成</button>
      </div>

      <div className="experiment-tree">
        {folderRows.map(({ folder, rows }) => {
          const closed = isClosed(folder.id);
          const isSystemFolder = folder.id === "";
          return (
            <div className="folder-group" key={folder.id || "__uncategorized__"}>
              <div className="folder-row-wrap">
                <button className="folder-row" onClick={() => toggleGroup(folder.id)}>
                  <span className="folder-arrow">{closed ? "▸" : "▾"}</span>
                  <span className="folder-icon">{closed ? "📁" : "📂"}</span>
                  <span className="folder-name">{folder.name}</span>
                  <span className="folder-count">{rows.length}</span>
                </button>
                {!isSystemFolder && (
                  <div className="folder-menu">
                    <button title="フォルダ名を変更" onClick={() => onRenameFolder(folder)}>名前</button>
                    <button title="フォルダを削除" onClick={() => onDeleteFolder(folder)}>削除</button>
                  </div>
                )}
              </div>

              {!closed && (
                <div className="folder-children">
                  {rows.length === 0 && <div className="empty-folder">このフォルダに実験はありません</div>}
                  {rows.map((s) => (
                    <div
                      className={`experiment-node ${s.id === selectedId ? "selected" : ""}`}
                      key={s.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => onSelect(s.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") onSelect(s.id);
                      }}
                    >
                      <div className="node-line">
                        <span className="node-branch">└</span>
                        <span className="node-icon">🧾</span>
                        <div className="node-main">
                          <h3>{s.title || "無題の実験"}</h3>
                          <p>{s.date} ・ {s.solvent || "溶媒未入力"} ・ {s.product_count}生成物</p>
                          <div className="chips compact">
                            {s.tag_names.slice(0, 3).map((tag) => <span className="chip" key={tag}>#{tag}</span>)}
                          </div>
                        </div>
                        <div className="node-side">
                          <div className="node-yield">
                            {s.best_yield === null ? "—" : `${s.best_yield}%`}
                          </div>
                          <select
                            className="folder-select"
                            value={s.folder_id || ""}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => {
                              e.stopPropagation();
                              onMoveExperiment(s.id, e.target.value);
                            }}
                          >
                            <option value="">未分類</option>
                            {folders.map((f) => (
                              <option value={f.id} key={f.id}>{f.name}</option>
                            ))}
                          </select>
                        </div>
                        <button
                          className="node-delete-button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDelete(s.id);
                          }}
                          title="この実験を削除"
                        >
                          削除
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}

        {filtered.length === 0 && <div className="empty">該当する実験がありません。</div>}
      </div>
    </section>
  );
}


function TagEditor({
  tags,
  onChange
}: {
  tags: string[];
  onChange: (tags: string[]) => void;
}) {
  const [draft, setDraft] = useState("");

  function addTagsFromText(text: string) {
    const nextTags = text
      .split(/[,\n]/)
      .map((tag) => tag.trim().replace(/^#/, ""))
      .filter(Boolean);

    if (nextTags.length === 0) return;

    const merged = Array.from(new Set([...tags, ...nextTags]));
    onChange(merged);
    setDraft("");
  }

  return (
    <div className="tag-editor">
      <div className="tag-chip-list">
        {tags.length === 0 && <span className="tag-placeholder">タグ未設定</span>}
        {tags.map((tag) => (
          <span className="tag-edit-chip" key={tag}>
            #{tag}
            <button
              type="button"
              onClick={() => onChange(tags.filter((t) => t !== tag))}
              title="タグを削除"
            >
              ×
            </button>
          </span>
        ))}
      </div>
      <input
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === ",") {
            e.preventDefault();
            addTagsFromText(draft);
          }
          if (e.key === "Backspace" && draft === "" && tags.length > 0) {
            onChange(tags.slice(0, -1));
          }
        }}
        onBlur={() => addTagsFromText(draft)}
        placeholder="タグを入力してEnter（例：Suzuki反応）"
      />
    </div>
  );
}

function HeaderEditor({
  experiment,
  setExperiment,
  onSave,
  onExport,
  onExportPdf,
  onDelete
}: {
  experiment: Experiment;
  setExperiment: (e: Experiment) => void;
  onSave: () => void;
  onExport: () => void;
  onExportPdf: () => void;
  onDelete: () => void;
}) {
  return (
    <section className="panel hero">
      <div className="hero-top">
        <div>
          <label className="mini-label">実験タイトル</label>
          <input
            className="title-input"
            value={experiment.title}
            onChange={(e) => setExperiment({ ...experiment, title: e.target.value })}
            placeholder="例：Suzukiカップリング反応の条件検討"
          />
          <p className="muted">
            実験ID：{experiment.id}　作成：{experiment.created_at || "—"}　更新：{experiment.updated_at || "—"}
          </p>
        </div>
        <div className="hero-actions">
          <button className="danger-button" onClick={onDelete}>実験を削除</button>
          <button className="ghost" onClick={onExport}>JSON出力</button>
          <button className="ghost" onClick={onExportPdf}>PDF出力</button>
          <button className="primary" onClick={onSave}>保存</button>
        </div>
      </div>

      <div className="grid-5">
        <label>
          日付
          <input
            type="date"
            value={experiment.date}
            onChange={(e) => setExperiment({ ...experiment, date: e.target.value })}
          />
        </label>
        <label>
          溶媒
          <input
            value={experiment.solvent}
            onChange={(e) => setExperiment({ ...experiment, solvent: e.target.value })}
            placeholder="toluene"
          />
        </label>
        <label>
          温度
          <input
            value={experiment.temperature}
            onChange={(e) => setExperiment({ ...experiment, temperature: e.target.value })}
            placeholder="reflux / 70 °C"
          />
        </label>
        <label>
          時間
          <input
            value={experiment.reaction_time}
            onChange={(e) => setExperiment({ ...experiment, reaction_time: e.target.value })}
            placeholder="1 h"
          />
        </label>
        <label className="tag-field">
          タグ
          <TagEditor
            tags={experiment.tags}
            onChange={(tags) => setExperiment({ ...experiment, tags })}
          />
        </label>
      </div>
    </section>
  );
}



function ReagentTable({
  experiment,
  setExperiment,
  chemicals
}: {
  experiment: Experiment;
  setExperiment: (e: Experiment) => void;
  chemicals: Chemical[];
}) {
  const rows = experiment.reagents.map((row) => ({ ...row, amount_unit: row.amount_unit || "mg" }));

  function setRows(nextRows: Reagent[]) {
    setExperiment({ ...experiment, reagents: nextRows });
  }

  return (
    <section className="panel">
      <div className="section-head">
        <div>
          <h2>1. 試薬・等量</h2>
          <p>再計算ボタンで、単位がmgの行だけ 分子量(g/mol) + 使用量(mg) から mmol / eq を計算</p>
        </div>
        <div className="button-row">
          <button
            className="ghost"
            onClick={() => setRows(recalcReagents([...rows, emptyReagent(rows.length)]))}
          >
            ＋ 試薬を追加
          </button>
          <button
            className="ghost"
            onClick={() => setRows(recalcReagents(rows))}
          >
            mmol / eq 再計算
          </button>
        </div>
      </div>

      <div className="calc-hint">
        計算対象：<code>分子量(g/mol)</code> と <code>使用量(mg)</code> が入っている行のみ。
        <span> mL、uL、g、mmolなどの行は計算から除外します。</span>
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>台帳</th>
              <th>試薬名</th>
              <th>分子量<br />(g/mol)</th>
              <th>使用量</th>
              <th>単位</th>
              <th>mmol</th>
              <th>eq</th>
              <th>純度</th>
              <th>備考</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={r.amount_unit !== "mg" ? "reagent-excluded" : ""}>
                <td>
                  <select
                    className="chemical-select"
                    value=""
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => {
                      const chemical = chemicals.find((c) => c.id === e.target.value);
                      if (!chemical) return;
                      setRows(updateById(rows, r.id, {
                        name: chemical.name,
                        mol_weight: chemical.mol_weight,
                        note: r.note || (chemical.cas_number ? `CAS: ${chemical.cas_number}` : "")
                      }));
                    }}
                  >
                    <option value="">選択</option>
                    {chemicals.map((chemical) => (
                      <option value={chemical.id} key={chemical.id}>
                        {chemical.name}{chemical.cas_number ? ` / ${chemical.cas_number}` : ""}
                      </option>
                    ))}
                  </select>
                </td>
                <td><input value={r.name} onChange={(e) => setRows(updateById(rows, r.id, { name: e.target.value }))} /></td>
                <td>
                  <input
                    value={numberInputValue(r.mol_weight)}
                    onChange={(e) => setRows(updateById(rows, r.id, { mol_weight: toNumberOrNull(e.target.value) }))}
                    placeholder="150.14"
                  />
                </td>
                <td>
                  <input
                    value={r.amount}
                    onChange={(e) => setRows(updateById(rows, r.id, { amount: e.target.value }))}
                    placeholder="23.4"
                  />
                </td>
                <td>
                  <select
                    className="unit-select"
                    value={r.amount_unit || "mg"}
                    onChange={(e) => setRows(updateById(rows, r.id, { amount_unit: e.target.value }))}
                  >
                    {REAGENT_AMOUNT_UNITS.map((unit) => (
                      <option value={unit} key={unit}>{unit}</option>
                    ))}
                  </select>
                </td>
                <td>
                  <input
                    className="calculated-input"
                    value={numberInputValue(r.mmol)}
                    onChange={(e) => setRows(updateById(rows, r.id, { mmol: toNumberOrNull(e.target.value) }))}
                    placeholder={r.amount_unit === "mg" ? "自動" : "除外"}
                  />
                </td>
                <td>
                  <input
                    className={r.equiv === 1 ? "reference-eq" : "calculated-input"}
                    value={numberInputValue(r.equiv)}
                    onChange={(e) => setRows(updateById(rows, r.id, { equiv: toNumberOrNull(e.target.value) }))}
                    title="eq=1にしたmg行を基準に、再計算ボタンで他のeqを計算"
                    placeholder={r.amount_unit === "mg" ? "自動" : "除外"}
                  />
                </td>
                <td><input value={r.purity} onChange={(e) => setRows(updateById(rows, r.id, { purity: e.target.value }))} placeholder=">99%" /></td>
                <td><input value={r.note} onChange={(e) => setRows(updateById(rows, r.id, { note: e.target.value }))} /></td>
                <td><button className="icon" onClick={() => setRows(recalcReagents(rows.filter((x) => x.id !== r.id)))}>×</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function AttachmentGallery({
  title,
  attachments,
  onDelete,
  onUpdateNote,
  onPreview
}: {
  title?: string;
  attachments: Attachment[];
  onDelete: (id: string) => void;
  onUpdateNote: (id: string, note: string) => void;
  onPreview: (attachment: Attachment) => void;
}) {
  const previews = useAttachmentPreviews(attachments);

  return (
    <div className="attachment-block">
      {title && <h4>{title}</h4>}
      {attachments.length === 0 && <p className="muted">画像・ファイルはまだありません。</p>}
      <div className="attachments">
        {attachments.map((att) => (
          <div className="attachment" key={att.id}>
            <button className="preview-button" onClick={() => onPreview(att)}>
              {previews[att.id] ? (
                <img src={previews[att.id]} alt={att.file_name} />
              ) : (
                <div className="file-placeholder">FILE</div>
              )}
            </button>
            <div className="attachment-info">
              <strong>{ATTACHMENT_KIND_LABEL[att.kind]}</strong>
              <span title={att.file_path}>{att.file_name}</span>
              <input
                className="note-input"
                defaultValue={att.note}
                placeholder="メモ：測定条件、ピーク、状態など"
                onBlur={(e) => onUpdateNote(att.id, e.target.value)}
              />
            </div>
            <button className="icon danger" onClick={() => onDelete(att.id)}>×</button>
          </div>
        ))}
      </div>
    </div>
  );
}

function ProductCards({
  experiment,
  setExperiment,
  onAddAttachment,
  onDeleteAttachment,
  onUpdateAttachmentNote,
  onPreviewAttachment
}: {
  experiment: Experiment;
  setExperiment: (e: Experiment) => void;
  onAddAttachment: (productLabel: string | null, kind: AttachmentKind) => Promise<void>;
  onDeleteAttachment: (id: string) => void;
  onUpdateAttachmentNote: (id: string, note: string) => void;
  onPreviewAttachment: (attachment: Attachment) => void;
}) {
  const rows = experiment.products;

  function changeProductType(product: Product, product_type: ProductType) {
    setExperiment({
      ...experiment,
      products: updateById(rows, product.id, { product_type })
    });
  }

  function addProduct(type: ProductType) {
    setExperiment({
      ...experiment,
      products: [...rows, emptyProduct(rows, type)]
    });
  }

  return (
    <section className="panel">
      <div className="section-head">
        <div>
          <h2>2. 生成物</h2>
          <p>生成物ごとにラベルをつけ、収率・NMR・写真を紐づけ</p>
        </div>
        <div className="button-row">
          <button className="ghost" onClick={() => addProduct("main")}>＋ 主生成物</button>
          <button className="ghost" onClick={() => addProduct("byproduct")}>＋ 副生成物</button>
          <button className="ghost" onClick={() => addProduct("starting_material")}>＋ 原料回収</button>
        </div>
      </div>

      <div className="product-grid">
        {rows.map((p) => {
          const productAttachments = experiment.attachments.filter((a) => a.product_label === p.label);
          return (
            <article className="product-card" key={p.id}>
              <div className="product-card-head">
                <input
                  className="label-input"
                  value={p.label}
                  onChange={(e) => setExperiment({ ...experiment, products: updateById(rows, p.id, { label: e.target.value }) })}
                />
                <select
                  value={p.product_type}
                  onChange={(e) => changeProductType(p, e.target.value as ProductType)}
                >
                  {Object.entries(PRODUCT_TYPE_LABEL).map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
                <button className="icon danger" onClick={() => setExperiment({ ...experiment, products: rows.filter((x) => x.id !== p.id) })}>×</button>
              </div>

              <div className="grid-2">
                <label>化合物番号<input value={p.compound_no} onChange={(e) => setExperiment({ ...experiment, products: updateById(rows, p.id, { compound_no: e.target.value }) })} placeholder="3a / 4 / 5" /></label>
                <label>名称<input value={p.name} onChange={(e) => setExperiment({ ...experiment, products: updateById(rows, p.id, { name: e.target.value }) })} placeholder="benzyl isocyanide complex" /></label>
                <label>分子式<input value={p.formula} onChange={(e) => setExperiment({ ...experiment, products: updateById(rows, p.id, { formula: e.target.value }) })} placeholder="C12H10" /></label>
                <label>分子量<input value={numberInputValue(p.mol_weight)} onChange={(e) => setExperiment({ ...experiment, products: updateById(rows, p.id, { mol_weight: toNumberOrNull(e.target.value) }) })} /></label>
                <label>単離量<input value={p.isolated_amount} onChange={(e) => setExperiment({ ...experiment, products: updateById(rows, p.id, { isolated_amount: e.target.value }) })} placeholder="23.4 mg" /></label>
                <label>単離収率 %<input value={numberInputValue(p.isolated_yield)} onChange={(e) => setExperiment({ ...experiment, products: updateById(rows, p.id, { isolated_yield: toNumberOrNull(e.target.value) }) })} /></label>
                <label>NMR収率 %<input value={numberInputValue(p.nmr_yield)} onChange={(e) => setExperiment({ ...experiment, products: updateById(rows, p.id, { nmr_yield: toNumberOrNull(e.target.value) }) })} /></label>
              </div>

              <label>メモ
                <textarea
                  value={p.memo}
                  onChange={(e) => setExperiment({ ...experiment, products: updateById(rows, p.id, { memo: e.target.value }) })}
                  placeholder="色、性状、カラム条件、同定状況など"
                />
              </label>

              <div className="button-row wrap">
                <button className="mini" onClick={() => onAddAttachment(p.label, "nmr")}>＋ NMR</button>
                <button className="mini" onClick={() => onAddAttachment(p.label, "structure")}>＋ 構造式</button>
                <button className="mini" onClick={() => onAddAttachment(p.label, "tlc")}>＋ TLC</button>
                <button className="mini" onClick={() => onAddAttachment(p.label, "other")}>＋ その他</button>
              </div>

              <AttachmentGallery
                attachments={productAttachments}
                onDelete={onDeleteAttachment}
                onUpdateNote={onUpdateAttachmentNote}
                onPreview={onPreviewAttachment}
              />
            </article>
          );
        })}
      </div>
    </section>
  );
}

function ReactionPhotos({
  experiment,
  onAddAttachment,
  onDeleteAttachment,
  onUpdateAttachmentNote,
  onPreviewAttachment
}: {
  experiment: Experiment;
  onAddAttachment: (productLabel: string | null, kind: AttachmentKind) => Promise<void>;
  onDeleteAttachment: (id: string) => void;
  onUpdateAttachmentNote: (id: string, note: string) => void;
  onPreviewAttachment: (attachment: Attachment) => void;
}) {
  const photos = experiment.attachments.filter((a) => a.product_label === null && a.kind === "reaction_photo");

  return (
    <section className="panel">
      <div className="section-head">
        <div>
          <h2>3. 反応溶液の記録</h2>
          <p>開始前、加熱中、反応後、抽出後などの写真を保存</p>
        </div>
        <button className="ghost" onClick={() => onAddAttachment(null, "reaction_photo")}>＋ 写真を追加</button>
      </div>
      <AttachmentGallery
        attachments={photos}
        onDelete={onDeleteAttachment}
        onUpdateNote={onUpdateAttachmentNote}
        onPreview={onPreviewAttachment}
      />
    </section>
  );
}

function YieldSummary({ experiment }: { experiment: Experiment }) {
  return (
    <section className="panel">
      <div className="section-head">
        <div>
          <h2>4. 収率まとめ</h2>
          <p>生成物カードから自動で集計</p>
        </div>
      </div>

      <div className="stat-grid">
        <div className="stat">
          <span>生成物数</span>
          <strong>{experiment.products.length}</strong>
        </div>
        <div className="stat">
          <span>最高単離収率</span>
          <strong>{maxPercent(experiment.products.map((p) => p.isolated_yield))}</strong>
        </div>
        <div className="stat">
          <span>最高NMR収率</span>
          <strong>{maxPercent(experiment.products.map((p) => p.nmr_yield))}</strong>
        </div>
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>ラベル</th>
              <th>種類</th>
              <th>名称</th>
              <th>単離量</th>
              <th>単離収率</th>
              <th>NMR収率</th>
              <th>関連データ</th>
            </tr>
          </thead>
          <tbody>
            {experiment.products.map((p) => (
              <tr key={p.id}>
                <td><b>{p.label}</b></td>
                <td>{PRODUCT_TYPE_LABEL[p.product_type]}</td>
                <td>{p.name || "—"}</td>
                <td>{p.isolated_amount || "—"}</td>
                <td>{p.isolated_yield === null ? "—" : `${p.isolated_yield}%`}</td>
                <td>{p.nmr_yield === null ? "—" : `${p.nmr_yield}%`}</td>
                <td>{experiment.attachments.filter((a) => a.product_label === p.label).length}件</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function maxPercent(values: Array<number | null>) {
  const nums = values.filter((v): v is number => v !== null && Number.isFinite(v));
  return nums.length ? `${Math.max(...nums)}%` : "—";
}

function TaskPanel({
  experiment,
  setExperiment
}: {
  experiment: Experiment;
  setExperiment: (e: Experiment) => void;
}) {
  const rows = experiment.tasks;

  return (
    <section className="panel">
      <div className="section-head">
        <div>
          <h2>5. タスク管理</h2>
          <p>NMR解析、再現実験、融点測定、レポート作成など</p>
        </div>
        <button className="ghost" onClick={() => setExperiment({ ...experiment, tasks: [...rows, emptyTask(rows.length)] })}>＋ タスク追加</button>
      </div>

      <div className="task-list">
        {rows.map((task) => (
          <div className={`task ${task.status}`} key={task.id}>
            <input
              value={task.title}
              onChange={(e) => setExperiment({ ...experiment, tasks: updateById(rows, task.id, { title: e.target.value }) })}
              placeholder="例：P-01の1H NMRを解析"
            />
            <select
              value={task.related_product_label}
              onChange={(e) => setExperiment({ ...experiment, tasks: updateById(rows, task.id, { related_product_label: e.target.value }) })}
            >
              <option value="">生成物なし</option>
              {experiment.products.map((p) => <option value={p.label} key={p.id}>{p.label}</option>)}
            </select>
            <input
              type="date"
              value={task.due_date}
              onChange={(e) => setExperiment({ ...experiment, tasks: updateById(rows, task.id, { due_date: e.target.value }) })}
            />
            <select
              value={task.status}
              onChange={(e) => setExperiment({ ...experiment, tasks: updateById(rows, task.id, { status: e.target.value as TaskStatus }) })}
            >
              {Object.entries(TASK_STATUS_LABEL).map(([value, label]) => (
                <option value={value} key={value}>{label}</option>
              ))}
            </select>
            <button className="icon danger" onClick={() => setExperiment({ ...experiment, tasks: rows.filter((x) => x.id !== task.id) })}>×</button>
          </div>
        ))}
        {rows.length === 0 && <p className="muted">タスクはまだありません。</p>}
      </div>
    </section>
  );
}

function MemoPanel({
  experiment,
  setExperiment
}: {
  experiment: Experiment;
  setExperiment: (e: Experiment) => void;
}) {
  return (
    <section className="panel">
      <div className="section-head">
        <div>
          <h2>6. 実験メモ</h2>
          <p>操作、観察、TLC、精製条件、失敗メモなど</p>
        </div>
      </div>
      <textarea
        className="memo"
        value={experiment.memo}
        onChange={(e) => setExperiment({ ...experiment, memo: e.target.value })}
        placeholder="例：室温で撹拌後、80℃で加熱。反応後、酢酸エチルで抽出し、シリカゲルカラムで精製。"
      />
    </section>
  );
}

function ProductLibraryView({
  items,
  onRefresh,
  onOpenExperiment
}: {
  items: ProductLibraryItem[];
  onRefresh: () => void;
  onOpenExperiment: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [type, setType] = useState<ProductType | "all">("all");

  const filtered = items.filter((item) => {
    const q = query.toLowerCase();
    const text = [
      item.label,
      item.compound_no,
      item.name,
      item.formula,
      item.experiment_id,
      item.experiment_title,
      item.experiment_tags.join(" "),
      item.memo
    ].join(" ").toLowerCase();

    return text.includes(q) && (type === "all" || item.product_type === type);
  });

  return (
    <section className="panel full-panel">
      <div className="section-head">
        <div>
          <h2>生成物ライブラリ</h2>
          <p>すべての実験を横断して、生成物・副生成物・原料回収を検索</p>
        </div>
        <button className="ghost" onClick={onRefresh}>更新</button>
      </div>

      <div className="library-toolbar">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="ラベル、化合物番号、名称、タグ、実験名で検索"
        />
        <select value={type} onChange={(e) => setType(e.target.value as ProductType | "all")}>
          <option value="all">すべて</option>
          {Object.entries(PRODUCT_TYPE_LABEL).map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
      </div>

      <div className="stat-grid">
        <div className="stat"><span>登録生成物</span><strong>{items.length}</strong></div>
        <div className="stat"><span>表示中</span><strong>{filtered.length}</strong></div>
        <div className="stat"><span>添付あり</span><strong>{items.filter((i) => i.attachment_count > 0).length}</strong></div>
      </div>

      <div className="table-wrap">
        <table className="library-table">
          <thead>
            <tr>
              <th>実験</th>
              <th>日付</th>
              <th>ラベル</th>
              <th>化合物番号</th>
              <th>種類</th>
              <th>名称</th>
              <th>分子式</th>
              <th>単離収率</th>
              <th>NMR収率</th>
              <th>添付</th>
              <th>タグ</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((item) => (
              <tr key={item.product_id}>
                <td>
                  <button className="link-button" onClick={() => onOpenExperiment(item.experiment_id)}>
                    {item.experiment_title || item.experiment_id}
                  </button>
                  <small>{item.experiment_id}</small>
                </td>
                <td>{item.experiment_date}</td>
                <td><b>{item.label}</b></td>
                <td>{item.compound_no || "—"}</td>
                <td>{PRODUCT_TYPE_LABEL[item.product_type]}</td>
                <td>{item.name || "—"}</td>
                <td>{item.formula || "—"}</td>
                <td>{item.isolated_yield === null ? "—" : `${item.isolated_yield}%`}</td>
                <td>{item.nmr_yield === null ? "—" : `${item.nmr_yield}%`}</td>
                <td>{item.attachment_count}件</td>
                <td>
                  <div className="chips">
                    {item.experiment_tags.map((tag) => <span className="chip" key={tag}>#{tag}</span>)}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}



function ChemicalRegistryView({
  chemicals,
  onRefresh,
  onCreate,
  onUpdate,
  onDelete
}: {
  chemicals: Chemical[];
  onRefresh: () => void;
  onCreate: (name: string, molWeight: number | null, casNumber: string) => void;
  onUpdate: (chemical: Chemical, name: string, molWeight: number | null, casNumber: string) => void;
  onDelete: (chemical: Chemical) => void;
}) {
  const [query, setQuery] = useState("");
  const [newName, setNewName] = useState("");
  const [newMolWeight, setNewMolWeight] = useState("");
  const [newCasNumber, setNewCasNumber] = useState("");

  const filtered = chemicals.filter((chemical) => {
    const q = query.toLowerCase();
    return [chemical.name, chemical.cas_number, String(chemical.mol_weight ?? "")]
      .join(" ")
      .toLowerCase()
      .includes(q);
  });

  function handleCreate() {
    onCreate(newName, toNumberOrNull(newMolWeight), newCasNumber);
    setNewName("");
    setNewMolWeight("");
    setNewCasNumber("");
  }

  return (
    <section className="panel full-panel">
      <div className="section-head">
        <div>
          <h2>薬品台帳</h2>
          <p>よく使う薬品の薬品名・分子量・CAS番号を登録</p>
        </div>
        <button className="ghost" onClick={onRefresh}>更新</button>
      </div>

      <div className="chemical-create">
        <label>
          薬品名
          <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="例：安息香酸" />
        </label>
        <label>
          分子量(g/mol)
          <input value={newMolWeight} onChange={(e) => setNewMolWeight(e.target.value)} placeholder="122.12" />
        </label>
        <label>
          CAS番号
          <input value={newCasNumber} onChange={(e) => setNewCasNumber(e.target.value)} placeholder="65-85-0" />
        </label>
        <button className="primary" onClick={handleCreate}>＋ 登録</button>
      </div>

      <div className="library-toolbar">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="薬品名、CAS番号、分子量で検索"
        />
      </div>

      <div className="table-wrap">
        <table className="chemical-table">
          <thead>
            <tr>
              <th>薬品名</th>
              <th>分子量(g/mol)</th>
              <th>CAS番号</th>
              <th>更新日</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((chemical) => (
              <ChemicalRow
                key={chemical.id}
                chemical={chemical}
                onUpdate={onUpdate}
                onDelete={onDelete}
              />
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={5}>該当する薬品がありません。</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function ChemicalRow({
  chemical,
  onUpdate,
  onDelete
}: {
  chemical: Chemical;
  onUpdate: (chemical: Chemical, name: string, molWeight: number | null, casNumber: string) => void;
  onDelete: (chemical: Chemical) => void;
}) {
  const [name, setName] = useState(chemical.name);
  const [molWeight, setMolWeight] = useState(numberInputValue(chemical.mol_weight));
  const [casNumber, setCasNumber] = useState(chemical.cas_number);

  useEffect(() => {
    setName(chemical.name);
    setMolWeight(numberInputValue(chemical.mol_weight));
    setCasNumber(chemical.cas_number);
  }, [chemical]);

  return (
    <tr>
      <td><input value={name} onChange={(e) => setName(e.target.value)} /></td>
      <td><input value={molWeight} onChange={(e) => setMolWeight(e.target.value)} /></td>
      <td><input value={casNumber} onChange={(e) => setCasNumber(e.target.value)} /></td>
      <td>{chemical.updated_at || "—"}</td>
      <td>
        <div className="row-actions">
          <button className="ghost mini-button" onClick={() => onUpdate(chemical, name, toNumberOrNull(molWeight), casNumber)}>保存</button>
          <button className="danger-mini" onClick={() => onDelete(chemical)}>削除</button>
        </div>
      </td>
    </tr>
  );
}

function TaskLibraryView({
  items,
  onRefresh,
  onOpenExperiment
}: {
  items: TaskLibraryItem[];
  onRefresh: () => void;
  onOpenExperiment: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<TaskStatus | "all">("all");

  const filtered = items.filter((item) => {
    const q = query.toLowerCase();
    const text = [
      item.title,
      item.note,
      item.experiment_id,
      item.experiment_title,
      item.related_product_label,
      item.experiment_tags.join(" ")
    ].join(" ").toLowerCase();

    return text.includes(q) && (statusFilter === "all" || item.status === statusFilter);
  });

  const todoCount = items.filter((item) => item.status === "todo").length;
  const doingCount = items.filter((item) => item.status === "doing").length;
  const doneCount = items.filter((item) => item.status === "done").length;

  return (
    <section className="panel full-panel">
      <div className="section-head">
        <div>
          <h2>タスク一覧</h2>
          <p>すべての実験のタスクを横断して確認</p>
        </div>
        <button className="ghost" onClick={onRefresh}>更新</button>
      </div>

      <div className="library-toolbar">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="タスク名、実験名、生成物ラベル、タグで検索"
        />
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as TaskStatus | "all")}>
          <option value="all">すべて</option>
          {Object.entries(TASK_STATUS_LABEL).map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
      </div>

      <div className="stat-grid">
        <div className="stat"><span>未着手</span><strong>{todoCount}</strong></div>
        <div className="stat"><span>進行中</span><strong>{doingCount}</strong></div>
        <div className="stat"><span>完了</span><strong>{doneCount}</strong></div>
      </div>

      <div className="table-wrap">
        <table className="task-library-table">
          <thead>
            <tr>
              <th>状態</th>
              <th>タスク</th>
              <th>期限</th>
              <th>関連生成物</th>
              <th>実験</th>
              <th>タグ</th>
              <th>メモ</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((item) => (
              <tr key={item.task_id} className={`task-row-${item.status}`}>
                <td><span className={`status-pill ${item.status}`}>{TASK_STATUS_LABEL[item.status]}</span></td>
                <td><b>{item.title || "無題のタスク"}</b></td>
                <td>{item.due_date || "—"}</td>
                <td>{item.related_product_label || "—"}</td>
                <td>
                  <button className="link-button" onClick={() => onOpenExperiment(item.experiment_id)}>
                    {item.experiment_title || item.experiment_id}
                  </button>
                  <small>{item.experiment_date} ・ {item.experiment_id}</small>
                </td>
                <td>
                  <div className="chips">
                    {item.experiment_tags.map((tag) => <span className="chip" key={tag}>#{tag}</span>)}
                  </div>
                </td>
                <td>{item.note || "—"}</td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr>
                <td colSpan={7}>該当するタスクがありません。</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function BackupView({
  paths,
  backups,
  onCreateBackup,
  onRefresh
}: {
  paths: AppPaths | null;
  backups: BackupInfo[];
  onCreateBackup: () => void;
  onRefresh: () => void;
}) {
  return (
    <section className="panel full-panel">
      <div className="section-head">
        <div>
          <h2>バックアップ</h2>
          <p>SQLiteデータベースと添付画像フォルダをZIPにまとめて保存</p>
        </div>
        <div className="button-row">
          <button className="ghost" onClick={onRefresh}>一覧更新</button>
          <button className="primary" onClick={onCreateBackup}>バックアップ作成</button>
        </div>
      </div>

      <div className="backup-box">
        <h3>保存対象</h3>
        <p><b>DB:</b> {paths?.database_path ?? "—"}</p>
        <p><b>画像:</b> {paths?.attachments_dir ?? "—"}</p>
        <p><b>ZIP保存先:</b> {paths?.backups_dir ?? "—"}</p>
      </div>

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>バックアップファイル</th>
              <th>サイズ</th>
              <th>作成/更新日時</th>
              <th>パス</th>
            </tr>
          </thead>
          <tbody>
            {backups.map((b) => (
              <tr key={b.file_path}>
                <td><b>{b.file_name}</b></td>
                <td>{formatBytes(b.size_bytes)}</td>
                <td>{b.modified_at}</td>
                <td className="path-cell">{b.file_path}</td>
              </tr>
            ))}
            {backups.length === 0 && (
              <tr>
                <td colSpan={4}>まだバックアップがありません。</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function ImageModal({
  attachment,
  dataUrl,
  onClose
}: {
  attachment: Attachment | null;
  dataUrl: string;
  onClose: () => void;
}) {
  if (!attachment) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="image-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <h3>{attachment.file_name}</h3>
            <p>{ATTACHMENT_KIND_LABEL[attachment.kind]} ・ {attachment.product_label ?? "実験全体"}</p>
          </div>
          <button className="icon" onClick={onClose}>×</button>
        </div>
        {dataUrl ? (
          <img src={dataUrl} alt={attachment.file_name} />
        ) : (
          <div className="file-placeholder big">プレビューできません</div>
        )}
        <div className="modal-foot">
          <p><b>メモ:</b> {attachment.note || "—"}</p>
          <p className="path-cell">{attachment.file_path}</p>
        </div>
      </div>
    </div>
  );
}

function App() {
  const [paths, setPaths] = useState<AppPaths | null>(null);
  const [summaries, setSummaries] = useState<ExperimentSummary[]>([]);
  const [folders, setFolders] = useState<LabFolder[]>([]);
  const [productItems, setProductItems] = useState<ProductLibraryItem[]>([]);
  const [taskItems, setTaskItems] = useState<TaskLibraryItem[]>([]);
  const [chemicalItems, setChemicalItems] = useState<Chemical[]>([]);
  const [backups, setBackups] = useState<BackupInfo[]>([]);
  const [activeView, setActiveView] = useState<ViewMode>("experiments");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [experimentListCollapsed, setExperimentListCollapsed] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [experiment, setExperiment] = useState<Experiment | null>(null);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("起動中...");
  const [previewAttachment, setPreviewAttachment] = useState<Attachment | null>(null);
  const [previewDataUrl, setPreviewDataUrl] = useState("");

  async function refreshFolders() {
    const data = await listFolders();
    setFolders(data);
    return data;
  }

  async function refreshList() {
    const data = await listExperiments();
    setSummaries(data);
    return data;
  }

  async function refreshProductLibrary() {
    const data = await productLibrary();
    setProductItems(data);
  }

  async function refreshTaskLibrary() {
    const data = await taskLibrary();
    setTaskItems(data);
  }

  async function refreshChemicals() {
    const data = await listChemicals();
    setChemicalItems(data);
  }

  async function refreshBackups() {
    const data = await listBackups();
    setBackups(data);
  }

  async function selectExperiment(id: string) {
    setStatus("読み込み中...");
    const loaded = await loadExperiment(id);
    setSelectedId(id);
    setExperiment(loaded);
    setActiveView("experiments");
    setStatus("読み込み完了");
  }

  useEffect(() => {
    async function init() {
      try {
        const p = await appPaths();
        setPaths(p);
        await refreshFolders();
        const list = await refreshList();
        await refreshProductLibrary();
        await refreshTaskLibrary();
        await refreshChemicals();
        await refreshBackups();
        if (list[0]) await selectExperiment(list[0].id);
        else setStatus("新しい実験を作成してください");
      } catch (e) {
        setStatus(`エラー: ${String(e)}`);
      }
    }
    init();
  }, []);

  async function handleCreate() {
    try {
      const created = await createExperiment(`新規実験 ${today()}`);
      await refreshList();
      await refreshProductLibrary();
      await refreshTaskLibrary();
      setSelectedId(created.id);
      setExperiment(created);
      setActiveView("experiments");
      setStatus("新しい実験を作成しました");
    } catch (e) {
      setStatus(`作成エラー: ${String(e)}`);
    }
  }

  async function handleSave() {
    if (!experiment) return;
    try {
      const saved = await saveExperiment(experiment);
      setExperiment(saved);
      await refreshList();
      await refreshProductLibrary();
      await refreshTaskLibrary();
      setStatus("保存しました");
    } catch (e) {
      setStatus(`保存エラー: ${String(e)}`);
    }
  }

  async function handleDelete(id: string) {
    const target = summaries.find((s) => s.id === id);
    const title = target?.title || experiment?.title || id;
    const ok = confirm(
      `実験データを削除しますか？\n\n対象：${title}\nID：${id}\n\nこの操作により、実験データと関連する添付ファイルが削除されます。`
    );
    if (!ok) return;

    try {
      await deleteExperiment(id);
      const list = await refreshList();
      await refreshProductLibrary();
      await refreshTaskLibrary();
      if (selectedId === id) {
        if (list[0]) await selectExperiment(list[0].id);
        else {
          setSelectedId(null);
          setExperiment(null);
        }
      }
      setStatus("実験データを削除しました");
    } catch (e) {
      setStatus(`削除エラー: ${String(e)}`);
    }
  }



  async function handleCreateChemical(name: string, molWeight: number | null, casNumber: string) {
    try {
      await createChemical(name, molWeight, casNumber);
      await refreshChemicals();
      setStatus(`薬品「${name.trim()}」を登録しました`);
    } catch (e) {
      setStatus(`薬品登録エラー: ${String(e)}`);
    }
  }

  async function handleUpdateChemical(chemical: Chemical, name: string, molWeight: number | null, casNumber: string) {
    try {
      await updateChemical(chemical.id, name, molWeight, casNumber);
      await refreshChemicals();
      setStatus(`薬品「${name.trim()}」を更新しました`);
    } catch (e) {
      setStatus(`薬品更新エラー: ${String(e)}`);
    }
  }

  async function handleDeleteChemical(chemical: Chemical) {
    if (!confirm(`薬品台帳から「${chemical.name}」を削除しますか？\n\n既存の実験記録から試薬名が消えることはありません。`)) return;
    try {
      await deleteChemical(chemical.id);
      await refreshChemicals();
      setStatus(`薬品「${chemical.name}」を削除しました`);
    } catch (e) {
      setStatus(`薬品削除エラー: ${String(e)}`);
    }
  }

  async function handleCreateFolder() {
    const name = prompt("新しいフォルダ名を入力してください");
    if (!name || !name.trim()) return;

    try {
      await createFolder(name.trim());
      await refreshFolders();
      setStatus(`フォルダ「${name.trim()}」を作成しました`);
    } catch (e) {
      setStatus(`フォルダ作成エラー: ${String(e)}`);
    }
  }

  async function handleRenameFolder(folder: LabFolder) {
    const name = prompt("フォルダ名を変更してください", folder.name);
    if (!name || !name.trim() || name.trim() === folder.name) return;

    try {
      await renameFolder(folder.id, name.trim());
      await refreshFolders();
      setStatus(`フォルダ名を「${name.trim()}」に変更しました`);
    } catch (e) {
      setStatus(`フォルダ名変更エラー: ${String(e)}`);
    }
  }

  async function handleDeleteFolder(folder: LabFolder) {
    if (!confirm(`フォルダ「${folder.name}」を削除しますか？\\n中の実験は「未分類」に移動します。`)) return;

    try {
      await deleteFolder(folder.id);
      await refreshFolders();
      await refreshList();
      if (experiment?.folder_id === folder.id) {
        setExperiment({ ...experiment, folder_id: "" });
      }
      setStatus(`フォルダ「${folder.name}」を削除しました`);
    } catch (e) {
      setStatus(`フォルダ削除エラー: ${String(e)}`);
    }
  }

  async function handleMoveExperiment(experimentId: string, folderId: string) {
    try {
      await moveExperimentToFolder(experimentId, folderId);
      await refreshList();
      if (experiment?.id === experimentId) {
        setExperiment({ ...experiment, folder_id: folderId });
      }
      setStatus("実験をフォルダへ移動しました");
    } catch (e) {
      setStatus(`フォルダ移動エラー: ${String(e)}`);
    }
  }

  async function handleAddAttachment(productLabel: string | null, kind: AttachmentKind) {
    if (!experiment) return;
    try {
      const saved = await saveExperiment(experiment);
      setExperiment(saved);

      const selected = await open({
        multiple: true,
        filters: [
          { name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "bmp", "gif", "tif", "tiff"] },
          { name: "All files", extensions: ["*"] }
        ]
      });

      if (!selected) return;
      const paths = Array.isArray(selected) ? selected : [selected];
      for (const sourcePath of paths) {
        await importAttachment({
          experiment_id: saved.id,
          product_label: productLabel,
          kind,
          source_path: sourcePath,
          note: ""
        });
      }
      const loaded = await loadExperiment(saved.id);
      setExperiment(loaded);
      await refreshList();
      await refreshProductLibrary();
      setStatus("添付ファイルを追加しました");
    } catch (e) {
      setStatus(`添付エラー: ${String(e)}`);
    }
  }

  async function handleDeleteAttachment(id: string) {
    if (!experiment) return;
    if (!confirm("この添付ファイルを削除しますか？")) return;
    try {
      await deleteAttachment(id);
      const loaded = await loadExperiment(experiment.id);
      setExperiment(loaded);
      await refreshProductLibrary();
      setStatus("添付ファイルを削除しました");
    } catch (e) {
      setStatus(`添付削除エラー: ${String(e)}`);
    }
  }

  async function handleUpdateAttachmentNote(id: string, note: string) {
    if (!experiment) return;
    try {
      await updateAttachmentNote(id, note);
      const loaded = await loadExperiment(experiment.id);
      setExperiment(loaded);
      setStatus("添付メモを保存しました");
    } catch (e) {
      setStatus(`添付メモ保存エラー: ${String(e)}`);
    }
  }

  async function handlePreviewAttachment(attachment: Attachment) {
    setPreviewAttachment(attachment);
    setPreviewDataUrl("");
    try {
      const url = await attachmentDataUrl(attachment.id);
      setPreviewDataUrl(url);
    } catch {
      setPreviewDataUrl("");
    }
  }

  async function handleCreateBackup() {
    try {
      setStatus("バックアップ作成中...");
      const backup = await createBackup();
      await refreshBackups();
      setStatus(`バックアップを作成しました: ${backup.file_name}`);
    } catch (e) {
      setStatus(`バックアップエラー: ${String(e)}`);
    }
  }

  function handleExportJson() {
    if (!experiment) return;
    downloadText(`${experiment.id}.json`, JSON.stringify(experiment, null, 2));
  }

  return (
    <div className={`app ${sidebarCollapsed ? "sidebar-is-collapsed" : ""}`}>
      <Sidebar
        paths={paths}
        summaries={summaries}
        activeView={activeView}
        setActiveView={setActiveView}
        onCreate={handleCreate}
        collapsed={sidebarCollapsed}
        setCollapsed={setSidebarCollapsed}
      />

      <main>
        <header className="topbar">
          <div>
            <strong>LabNote</strong>
            <span>{status}</span>
          </div>
          {paths && <span className="path-pill">DB: {paths.database_path}</span>}
        </header>

        {activeView === "products" ? (
          <div className="single-layout">
            <ProductLibraryView
              items={productItems}
              onRefresh={refreshProductLibrary}
              onOpenExperiment={selectExperiment}
            />
          </div>
        ) : activeView === "tasks" ? (
          <div className="single-layout">
            <TaskLibraryView
              items={taskItems}
              onRefresh={refreshTaskLibrary}
              onOpenExperiment={selectExperiment}
            />
          </div>
        ) : activeView === "chemicals" ? (
          <div className="single-layout">
            <ChemicalRegistryView
              chemicals={chemicalItems}
              onRefresh={refreshChemicals}
              onCreate={handleCreateChemical}
              onUpdate={handleUpdateChemical}
              onDelete={handleDeleteChemical}
            />
          </div>
        ) : activeView === "backup" ? (
          <div className="single-layout">
            <BackupView
              paths={paths}
              backups={backups}
              onCreateBackup={handleCreateBackup}
              onRefresh={refreshBackups}
            />
          </div>
        ) : (
          <div className={`layout ${experimentListCollapsed ? "experiment-list-is-collapsed" : ""}`}>
            <ExperimentList
              summaries={summaries}
              folders={folders}
              selectedId={selectedId}
              search={search}
              setSearch={setSearch}
              onSelect={selectExperiment}
              onDelete={handleDelete}
              onCreateFolder={handleCreateFolder}
              onRenameFolder={handleRenameFolder}
              onDeleteFolder={handleDeleteFolder}
              onMoveExperiment={handleMoveExperiment}
              collapsed={experimentListCollapsed}
              setCollapsed={setExperimentListCollapsed}
            />

            <div className="editor">
              {!experiment ? (
                <section className="panel empty-state">
                  <h2>実験が選択されていません</h2>
                  <p>左の「新しい実験」から始めてください。</p>
                </section>
              ) : (
                <>
                  <HeaderEditor
                    experiment={experiment}
                    setExperiment={setExperiment}
                    onSave={handleSave}
                    onExport={handleExportJson}
                    onExportPdf={() => printExperimentPdf(experiment)}
                    onDelete={() => handleDelete(experiment.id)}
                  />
                  <ReagentTable experiment={experiment} setExperiment={setExperiment} chemicals={chemicalItems} />
                  <ReactionPhotos
                    experiment={experiment}
                    onAddAttachment={handleAddAttachment}
                    onDeleteAttachment={handleDeleteAttachment}
                    onUpdateAttachmentNote={handleUpdateAttachmentNote}
                    onPreviewAttachment={handlePreviewAttachment}
                  />
                  <ProductCards
                    experiment={experiment}
                    setExperiment={setExperiment}
                    onAddAttachment={handleAddAttachment}
                    onDeleteAttachment={handleDeleteAttachment}
                    onUpdateAttachmentNote={handleUpdateAttachmentNote}
                    onPreviewAttachment={handlePreviewAttachment}
                  />
                  <YieldSummary experiment={experiment} />
                  <TaskPanel experiment={experiment} setExperiment={setExperiment} />
                  <MemoPanel experiment={experiment} setExperiment={setExperiment} />
                </>
              )}
            </div>
          </div>
        )}
      </main>

      <ImageModal
        attachment={previewAttachment}
        dataUrl={previewDataUrl}
        onClose={() => {
          setPreviewAttachment(null);
          setPreviewDataUrl("");
        }}
      />
    </div>
  );
}

export default App;

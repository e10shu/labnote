export type ProductType = "main" | "byproduct" | "starting_material" | "intermediate" | "impurity" | "other";
export type AttachmentKind = "reaction_photo" | "nmr" | "structure" | "tlc" | "other";
export type TaskStatus = "todo" | "doing" | "done";
export type ViewMode = "experiments" | "products" | "tasks" | "chemicals" | "backup";

export type LabFolder = {
  id: string;
  name: string;
  position: number;
  created_at: string;
};

export type Chemical = {
  id: string;
  name: string;
  mol_weight: number | null;
  cas_number: string;
  created_at: string;
  updated_at: string;
};

export type Reagent = {
  id: string;
  name: string;
  mol_weight: number | null;
  amount: string;
  amount_unit: string;
  mmol: number | null;
  equiv: number | null;
  purity: string;
  note: string;
  position: number;
};

export type Product = {
  id: string;
  label: string;
  compound_no: string;
  name: string;
  product_type: ProductType;
  formula: string;
  mol_weight: number | null;
  isolated_amount: string;
  isolated_yield: number | null;
  nmr_yield: number | null;
  memo: string;
  position: number;
};

export type Attachment = {
  id: string;
  experiment_id: string;
  product_label: string | null;
  kind: AttachmentKind;
  file_name: string;
  file_path: string;
  note: string;
  created_at: string;
};

export type Task = {
  id: string;
  title: string;
  status: TaskStatus;
  due_date: string;
  related_product_label: string;
  note: string;
  position: number;
};

export type Experiment = {
  id: string;
  folder_id: string;
  title: string;
  date: string;
  scale: string;
  solvent: string;
  temperature: string;
  reaction_time: string;
  memo: string;
  tags: string[];
  reagents: Reagent[];
  products: Product[];
  tasks: Task[];
  attachments: Attachment[];
  created_at: string;
  updated_at: string;
};

export type ExperimentSummary = {
  id: string;
  folder_id: string;
  title: string;
  date: string;
  scale: string;
  solvent: string;
  tag_names: string[];
  product_count: number;
  best_yield: number | null;
  updated_at: string;
};

export type TaskLibraryItem = {
  task_id: string;
  experiment_id: string;
  experiment_title: string;
  experiment_date: string;
  experiment_tags: string[];
  title: string;
  status: TaskStatus;
  due_date: string;
  related_product_label: string;
  note: string;
  position: number;
};

export type ProductLibraryItem = {
  product_id: string;
  experiment_id: string;
  experiment_title: string;
  experiment_date: string;
  experiment_tags: string[];
  label: string;
  compound_no: string;
  name: string;
  product_type: ProductType;
  formula: string;
  mol_weight: number | null;
  isolated_amount: string;
  isolated_yield: number | null;
  nmr_yield: number | null;
  attachment_count: number;
  memo: string;
};

export type BackupInfo = {
  file_name: string;
  file_path: string;
  size_bytes: number;
  modified_at: string;
};

export type AppPaths = {
  data_dir: string;
  database_path: string;
  attachments_dir: string;
  backups_dir: string;
};

export const PRODUCT_TYPE_LABEL: Record<ProductType, string> = {
  main: "主生成物",
  byproduct: "副生成物",
  starting_material: "原料回収",
  intermediate: "中間体",
  impurity: "不純物",
  other: "その他"
};

export const ATTACHMENT_KIND_LABEL: Record<AttachmentKind, string> = {
  reaction_photo: "反応写真",
  nmr: "NMR",
  structure: "構造式",
  tlc: "TLC",
  other: "その他"
};

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  todo: "未着手",
  doing: "進行中",
  done: "完了"
};

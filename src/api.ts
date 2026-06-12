import { invoke } from "@tauri-apps/api/core";
import type {
  AppPaths,
  Attachment,
  AttachmentKind,
  BackupInfo,
  Chemical,
  Experiment,
  ExperimentSummary,
  LabFolder,
  TaskLibraryItem,
  ProductLibraryItem
} from "./types";

export function appPaths(): Promise<AppPaths> {
  return invoke("app_paths");
}


export function listChemicals(): Promise<Chemical[]> {
  return invoke("list_chemicals");
}

export function createChemical(name: string, molWeight: number | null, casNumber: string): Promise<Chemical> {
  return invoke("create_chemical", { name, molWeight, casNumber });
}

export function updateChemical(id: string, name: string, molWeight: number | null, casNumber: string): Promise<Chemical> {
  return invoke("update_chemical", { id, name, molWeight, casNumber });
}

export function deleteChemical(id: string): Promise<void> {
  return invoke("delete_chemical", { id });
}

export function listExperiments(): Promise<ExperimentSummary[]> {
  return invoke("list_experiments");
}

export function listFolders(): Promise<LabFolder[]> {
  return invoke("list_folders");
}

export function createFolder(name: string): Promise<LabFolder> {
  return invoke("create_folder", { name });
}

export function renameFolder(id: string, name: string): Promise<LabFolder> {
  return invoke("rename_folder", { id, name });
}

export function deleteFolder(id: string): Promise<void> {
  return invoke("delete_folder", { id });
}

export function moveExperimentToFolder(id: string, folderId: string): Promise<void> {
  return invoke("move_experiment_to_folder", { id, folderId });
}


export function createExperiment(title?: string, folderId?: string): Promise<Experiment> {
  return invoke("create_experiment", { title: title ?? null, folderId: folderId ?? null });
}

export function loadExperiment(id: string): Promise<Experiment> {
  return invoke("load_experiment", { id });
}

export function saveExperiment(experiment: Experiment): Promise<Experiment> {
  return invoke("save_experiment", { experiment });
}

export function deleteExperiment(id: string): Promise<void> {
  return invoke("delete_experiment", { id });
}

export function importAttachment(args: {
  experiment_id: string;
  product_label: string | null;
  kind: AttachmentKind;
  source_path: string;
  note?: string;
}): Promise<Attachment> {
  return invoke("import_attachment", {
    experimentId: args.experiment_id,
    productLabel: args.product_label,
    kind: args.kind,
    sourcePath: args.source_path,
    note: args.note ?? ""
  });
}

export function updateAttachmentNote(id: string, note: string): Promise<Attachment> {
  return invoke("update_attachment_note", { id, note });
}

export function deleteAttachment(id: string): Promise<void> {
  return invoke("delete_attachment", { id });
}

export function attachmentDataUrl(id: string): Promise<string> {
  return invoke("attachment_data_url", { id });
}

export function productLibrary(): Promise<ProductLibraryItem[]> {
  return invoke("product_library");
}

export function createBackup(): Promise<BackupInfo> {
  return invoke("create_backup");
}

export function listBackups(): Promise<BackupInfo[]> {
  return invoke("list_backups");
}

export function taskLibrary(): Promise<TaskLibraryItem[]> {
  return invoke("task_library");
}

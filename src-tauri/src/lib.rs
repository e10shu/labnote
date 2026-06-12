use base64::{engine::general_purpose, Engine as _};
use chrono::{DateTime, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    fs::File,
    io::{Read, Seek, Write},
    path::{Path, PathBuf},
};
use tauri::{Manager, State};
use uuid::Uuid;
use zip::{write::FileOptions, CompressionMethod, ZipWriter};

#[derive(Clone, Debug)]
struct LabPaths {
    data_dir: PathBuf,
    database_path: PathBuf,
    attachments_dir: PathBuf,
    backups_dir: PathBuf,
}

#[derive(Clone)]
struct AppState {
    paths: LabPaths,
}

#[derive(Serialize)]
struct AppPathsDto {
    data_dir: String,
    database_path: String,
    attachments_dir: String,
    backups_dir: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
struct LabFolder {
    id: String,
    name: String,
    position: i64,
    created_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
struct Chemical {
    id: String,
    name: String,
    mol_weight: Option<f64>,
    cas_number: String,
    created_at: String,
    updated_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
struct Reagent {
    id: String,
    name: String,
    mol_weight: Option<f64>,
    amount: String,
    amount_unit: String,
    mmol: Option<f64>,
    equiv: Option<f64>,
    purity: String,
    note: String,
    position: i64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
struct Product {
    id: String,
    label: String,
    compound_no: String,
    name: String,
    product_type: String,
    formula: String,
    mol_weight: Option<f64>,
    isolated_amount: String,
    isolated_yield: Option<f64>,
    nmr_yield: Option<f64>,
    memo: String,
    position: i64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
struct Attachment {
    id: String,
    experiment_id: String,
    product_label: Option<String>,
    kind: String,
    file_name: String,
    file_path: String,
    note: String,
    created_at: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
struct Task {
    id: String,
    title: String,
    status: String,
    due_date: String,
    related_product_label: String,
    note: String,
    position: i64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
struct Experiment {
    id: String,
    folder_id: String,
    title: String,
    date: String,
    scale: String,
    solvent: String,
    temperature: String,
    reaction_time: String,
    memo: String,
    tags: Vec<String>,
    reagents: Vec<Reagent>,
    products: Vec<Product>,
    tasks: Vec<Task>,
    attachments: Vec<Attachment>,
    created_at: String,
    updated_at: String,
}

#[derive(Debug, Serialize)]
struct ExperimentSummary {
    id: String,
    folder_id: String,
    title: String,
    date: String,
    scale: String,
    solvent: String,
    tag_names: Vec<String>,
    product_count: i64,
    best_yield: Option<f64>,
    updated_at: String,
}

#[derive(Debug, Serialize)]
struct TaskLibraryItem {
    task_id: String,
    experiment_id: String,
    experiment_title: String,
    experiment_date: String,
    experiment_tags: Vec<String>,
    title: String,
    status: String,
    due_date: String,
    related_product_label: String,
    note: String,
    position: i64,
}

#[derive(Debug, Serialize)]
struct ProductLibraryItem {
    product_id: String,
    experiment_id: String,
    experiment_title: String,
    experiment_date: String,
    experiment_tags: Vec<String>,
    label: String,
    compound_no: String,
    name: String,
    product_type: String,
    formula: String,
    mol_weight: Option<f64>,
    isolated_amount: String,
    isolated_yield: Option<f64>,
    nmr_yield: Option<f64>,
    attachment_count: i64,
    memo: String,
}

#[derive(Debug, Serialize)]
struct BackupInfo {
    file_name: String,
    file_path: String,
    size_bytes: u64,
    modified_at: String,
}

fn now_iso() -> String {
    Utc::now().to_rfc3339()
}

fn today() -> String {
    Utc::now().format("%Y-%m-%d").to_string()
}

fn app_data_root() -> Result<PathBuf, String> {
    let base = dirs::document_dir()
        .or_else(dirs::data_local_dir)
        .ok_or_else(|| "保存先ディレクトリを取得できませんでした".to_string())?;
    Ok(base.join("LabNoteData"))
}

fn init_paths() -> Result<LabPaths, String> {
    let data_dir = app_data_root()?;
    let attachments_dir = data_dir.join("attachments");
    let backups_dir = data_dir.join("backups");
    let database_path = data_dir.join("labnote.sqlite");

    fs::create_dir_all(&attachments_dir).map_err(|e| e.to_string())?;
    fs::create_dir_all(&backups_dir).map_err(|e| e.to_string())?;
    fs::create_dir_all(attachments_dir.join("reaction_photo")).map_err(|e| e.to_string())?;
    fs::create_dir_all(attachments_dir.join("nmr")).map_err(|e| e.to_string())?;
    fs::create_dir_all(attachments_dir.join("structure")).map_err(|e| e.to_string())?;
    fs::create_dir_all(attachments_dir.join("tlc")).map_err(|e| e.to_string())?;
    fs::create_dir_all(attachments_dir.join("other")).map_err(|e| e.to_string())?;

    let paths = LabPaths {
        data_dir,
        database_path,
        attachments_dir,
        backups_dir,
    };

    init_db(&paths)?;
    Ok(paths)
}

fn conn(paths: &LabPaths) -> Result<Connection, String> {
    Connection::open(&paths.database_path).map_err(|e| e.to_string())
}

fn column_exists(c: &Connection, table: &str, column: &str) -> Result<bool, String> {
    let mut stmt = c
        .prepare(&format!("PRAGMA table_info({})", table))
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| row.get::<_, String>(1))
        .map_err(|e| e.to_string())?;

    for row in rows {
        if row.map_err(|e| e.to_string())? == column {
            return Ok(true);
        }
    }
    Ok(false)
}

fn init_db(paths: &LabPaths) -> Result<(), String> {
    let c = conn(paths)?;
    c.execute_batch(
        r#"
        PRAGMA foreign_keys = ON;

        CREATE TABLE IF NOT EXISTS experiments (
            id TEXT PRIMARY KEY,
            folder_id TEXT NOT NULL DEFAULT '',
            title TEXT NOT NULL,
            date TEXT NOT NULL,
            scale TEXT NOT NULL DEFAULT '',
            solvent TEXT NOT NULL DEFAULT '',
            temperature TEXT NOT NULL DEFAULT '',
            reaction_time TEXT NOT NULL DEFAULT '',
            memo TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS chemicals (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            mol_weight REAL,
            cas_number TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS folders (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            position INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS reagents (
            id TEXT PRIMARY KEY,
            experiment_id TEXT NOT NULL,
            name TEXT NOT NULL DEFAULT '',
            mol_weight REAL,
            amount TEXT NOT NULL DEFAULT '',
            amount_unit TEXT NOT NULL DEFAULT 'mg',
            mmol REAL,
            equiv REAL,
            purity TEXT NOT NULL DEFAULT '',
            note TEXT NOT NULL DEFAULT '',
            position INTEGER NOT NULL DEFAULT 0,
            FOREIGN KEY(experiment_id) REFERENCES experiments(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS products (
            id TEXT PRIMARY KEY,
            experiment_id TEXT NOT NULL,
            label TEXT NOT NULL,
            compound_no TEXT NOT NULL DEFAULT '',
            name TEXT NOT NULL DEFAULT '',
            product_type TEXT NOT NULL DEFAULT 'main',
            formula TEXT NOT NULL DEFAULT '',
            mol_weight REAL,
            isolated_amount TEXT NOT NULL DEFAULT '',
            isolated_yield REAL,
            nmr_yield REAL,
            memo TEXT NOT NULL DEFAULT '',
            position INTEGER NOT NULL DEFAULT 0,
            FOREIGN KEY(experiment_id) REFERENCES experiments(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS attachments (
            id TEXT PRIMARY KEY,
            experiment_id TEXT NOT NULL,
            product_label TEXT,
            kind TEXT NOT NULL DEFAULT 'other',
            file_name TEXT NOT NULL,
            file_path TEXT NOT NULL,
            note TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            FOREIGN KEY(experiment_id) REFERENCES experiments(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS tags (
            id TEXT PRIMARY KEY,
            experiment_id TEXT NOT NULL,
            tag_name TEXT NOT NULL,
            FOREIGN KEY(experiment_id) REFERENCES experiments(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS tasks (
            id TEXT PRIMARY KEY,
            experiment_id TEXT NOT NULL,
            title TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'todo',
            due_date TEXT NOT NULL DEFAULT '',
            related_product_label TEXT NOT NULL DEFAULT '',
            note TEXT NOT NULL DEFAULT '',
            position INTEGER NOT NULL DEFAULT 0,
            FOREIGN KEY(experiment_id) REFERENCES experiments(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_reagents_experiment_id ON reagents(experiment_id);
        CREATE INDEX IF NOT EXISTS idx_products_experiment_id ON products(experiment_id);
        CREATE INDEX IF NOT EXISTS idx_attachments_experiment_id ON attachments(experiment_id);
        CREATE INDEX IF NOT EXISTS idx_tags_experiment_id ON tags(experiment_id);
        CREATE INDEX IF NOT EXISTS idx_tasks_experiment_id ON tasks(experiment_id);
        "#
    )
    .map_err(|e| e.to_string())?;

    if !column_exists(&c, "experiments", "folder_id")? {
        c.execute("ALTER TABLE experiments ADD COLUMN folder_id TEXT NOT NULL DEFAULT ''", [])
            .map_err(|e| e.to_string())?;
    }

    c.execute(
        "CREATE INDEX IF NOT EXISTS idx_experiments_folder_id ON experiments(folder_id)",
        [],
    )
    .map_err(|e| e.to_string())?;

    if !column_exists(&c, "reagents", "amount_unit")? {
        c.execute("ALTER TABLE reagents ADD COLUMN amount_unit TEXT NOT NULL DEFAULT 'mg'", [])
            .map_err(|e| e.to_string())?;
    }

    c.execute("CREATE INDEX IF NOT EXISTS idx_chemicals_name ON chemicals(name)", [])
        .map_err(|e| e.to_string())?;
    c.execute("CREATE INDEX IF NOT EXISTS idx_chemicals_cas_number ON chemicals(cas_number)", [])
        .map_err(|e| e.to_string())?;

    Ok(())
}

fn sample_experiment(title: Option<String>, folder_id: Option<String>) -> Experiment {
    let id = format!("EXP-{}", Utc::now().format("%Y%m%d-%H%M%S"));
    let timestamp = now_iso();

    Experiment {
        id,
        folder_id: folder_id.unwrap_or_default(),
        title: title.unwrap_or_else(|| "新規実験".to_string()),
        date: today(),
        scale: "".to_string(),
        solvent: "".to_string(),
        temperature: "".to_string(),
        reaction_time: "".to_string(),
        memo: "".to_string(),
        tags: vec!["条件検討".to_string()],
        reagents: vec![
            Reagent {
                id: Uuid::new_v4().to_string(),
                name: "".to_string(),
                mol_weight: None,
                amount: "".to_string(),
                amount_unit: "mg".to_string(),
                mmol: None,
                equiv: Some(1.0),
                purity: "".to_string(),
                note: "".to_string(),
                position: 0,
            }
        ],
        products: vec![
            Product {
                id: Uuid::new_v4().to_string(),
                label: "P-01".to_string(),
                compound_no: "".to_string(),
                name: "".to_string(),
                product_type: "main".to_string(),
                formula: "".to_string(),
                mol_weight: None,
                isolated_amount: "".to_string(),
                isolated_yield: None,
                nmr_yield: None,
                memo: "".to_string(),
                position: 0,
            }
        ],
        tasks: vec![],
        attachments: vec![],
        created_at: timestamp.clone(),
        updated_at: timestamp,
    }
}

fn save_experiment_to_db(paths: &LabPaths, experiment: &Experiment) -> Result<Experiment, String> {
    let mut c = conn(paths)?;
    let tx = c.transaction().map_err(|e| e.to_string())?;
    let timestamp = now_iso();

    let existing_created_at: Option<String> = tx
        .query_row(
            "SELECT created_at FROM experiments WHERE id = ?1",
            params![experiment.id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;

    let created_at = existing_created_at.unwrap_or_else(|| {
        if experiment.created_at.is_empty() {
            timestamp.clone()
        } else {
            experiment.created_at.clone()
        }
    });

    tx.execute(
        r#"
        INSERT INTO experiments
          (id, folder_id, title, date, scale, solvent, temperature, reaction_time, memo, created_at, updated_at)
        VALUES
          (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
        ON CONFLICT(id) DO UPDATE SET
          folder_id = excluded.folder_id,
          title = excluded.title,
          date = excluded.date,
          scale = excluded.scale,
          solvent = excluded.solvent,
          temperature = excluded.temperature,
          reaction_time = excluded.reaction_time,
          memo = excluded.memo,
          updated_at = excluded.updated_at
        "#,
        params![
            experiment.id,
            experiment.folder_id,
            experiment.title,
            experiment.date,
            experiment.scale,
            experiment.solvent,
            experiment.temperature,
            experiment.reaction_time,
            experiment.memo,
            created_at,
            timestamp
        ],
    )
    .map_err(|e| e.to_string())?;

    tx.execute("DELETE FROM reagents WHERE experiment_id = ?1", params![experiment.id])
        .map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM products WHERE experiment_id = ?1", params![experiment.id])
        .map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM tags WHERE experiment_id = ?1", params![experiment.id])
        .map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM tasks WHERE experiment_id = ?1", params![experiment.id])
        .map_err(|e| e.to_string())?;

    for (idx, r) in experiment.reagents.iter().enumerate() {
        tx.execute(
            r#"
            INSERT INTO reagents
              (id, experiment_id, name, mol_weight, amount, amount_unit, mmol, equiv, purity, note, position)
            VALUES
              (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
            "#,
            params![
                if r.id.is_empty() { Uuid::new_v4().to_string() } else { r.id.clone() },
                experiment.id,
                r.name,
                r.mol_weight,
                r.amount,
                if r.amount_unit.is_empty() { "mg".to_string() } else { r.amount_unit.clone() },
                r.mmol,
                r.equiv,
                r.purity,
                r.note,
                idx as i64
            ],
        )
        .map_err(|e| e.to_string())?;
    }

    for (idx, p) in experiment.products.iter().enumerate() {
        tx.execute(
            r#"
            INSERT INTO products
              (id, experiment_id, label, compound_no, name, product_type, formula, mol_weight,
               isolated_amount, isolated_yield, nmr_yield, memo, position)
            VALUES
              (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
            "#,
            params![
                if p.id.is_empty() { Uuid::new_v4().to_string() } else { p.id.clone() },
                experiment.id,
                p.label,
                p.compound_no,
                p.name,
                p.product_type,
                p.formula,
                p.mol_weight,
                p.isolated_amount,
                p.isolated_yield,
                p.nmr_yield,
                p.memo,
                idx as i64
            ],
        )
        .map_err(|e| e.to_string())?;
    }

    for tag in experiment.tags.iter().map(|t| t.trim()).filter(|t| !t.is_empty()) {
        tx.execute(
            "INSERT INTO tags (id, experiment_id, tag_name) VALUES (?1, ?2, ?3)",
            params![Uuid::new_v4().to_string(), experiment.id, tag],
        )
        .map_err(|e| e.to_string())?;
    }

    for (idx, t) in experiment.tasks.iter().enumerate() {
        tx.execute(
            r#"
            INSERT INTO tasks
              (id, experiment_id, title, status, due_date, related_product_label, note, position)
            VALUES
              (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
            "#,
            params![
                if t.id.is_empty() { Uuid::new_v4().to_string() } else { t.id.clone() },
                experiment.id,
                t.title,
                t.status,
                t.due_date,
                t.related_product_label,
                t.note,
                idx as i64
            ],
        )
        .map_err(|e| e.to_string())?;
    }

    tx.commit().map_err(|e| e.to_string())?;
    load_experiment_from_db(paths, &experiment.id)
}

fn load_experiment_from_db(paths: &LabPaths, id: &str) -> Result<Experiment, String> {
    let c = conn(paths)?;

    let mut experiment = c
        .query_row(
            r#"
            SELECT id, folder_id, title, date, scale, solvent, temperature, reaction_time, memo, created_at, updated_at
            FROM experiments
            WHERE id = ?1
            "#,
            params![id],
            |row| {
                Ok(Experiment {
                    id: row.get(0)?,
                    folder_id: row.get(1)?,
                    title: row.get(2)?,
                    date: row.get(3)?,
                    scale: row.get(4)?,
                    solvent: row.get(5)?,
                    temperature: row.get(6)?,
                    reaction_time: row.get(7)?,
                    memo: row.get(8)?,
                    tags: vec![],
                    reagents: vec![],
                    products: vec![],
                    tasks: vec![],
                    attachments: vec![],
                    created_at: row.get(9)?,
                    updated_at: row.get(10)?,
                })
            },
        )
        .map_err(|e| e.to_string())?;

    experiment.tags = query_tags(&c, id)?;
    experiment.reagents = query_reagents(&c, id)?;
    experiment.products = query_products(&c, id)?;
    experiment.tasks = query_tasks(&c, id)?;
    experiment.attachments = query_attachments(&c, id)?;

    Ok(experiment)
}

fn query_chemicals(c: &Connection) -> Result<Vec<Chemical>, String> {
    let mut stmt = c
        .prepare("SELECT id, name, mol_weight, cas_number, created_at, updated_at FROM chemicals ORDER BY name COLLATE NOCASE, updated_at DESC")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok(Chemical {
                id: row.get(0)?,
                name: row.get(1)?,
                mol_weight: row.get(2)?,
                cas_number: row.get(3)?,
                created_at: row.get(4)?,
                updated_at: row.get(5)?,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut out = vec![];
    for row in rows {
        out.push(row.map_err(|e| e.to_string())?);
    }
    Ok(out)
}

fn query_chemical_by_id(c: &Connection, id: &str) -> Result<Chemical, String> {
    c.query_row(
        "SELECT id, name, mol_weight, cas_number, created_at, updated_at FROM chemicals WHERE id = ?1",
        params![id],
        |row| {
            Ok(Chemical {
                id: row.get(0)?,
                name: row.get(1)?,
                mol_weight: row.get(2)?,
                cas_number: row.get(3)?,
                created_at: row.get(4)?,
                updated_at: row.get(5)?,
            })
        },
    )
    .map_err(|e| e.to_string())
}

fn query_folders(c: &Connection) -> Result<Vec<LabFolder>, String> {
    let mut stmt = c
        .prepare("SELECT id, name, position, created_at FROM folders ORDER BY position, created_at")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            Ok(LabFolder {
                id: row.get(0)?,
                name: row.get(1)?,
                position: row.get(2)?,
                created_at: row.get(3)?,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut out = vec![];
    for row in rows {
        out.push(row.map_err(|e| e.to_string())?);
    }
    Ok(out)
}

fn query_folder_by_id(c: &Connection, id: &str) -> Result<LabFolder, String> {
    c.query_row(
        "SELECT id, name, position, created_at FROM folders WHERE id = ?1",
        params![id],
        |row| {
            Ok(LabFolder {
                id: row.get(0)?,
                name: row.get(1)?,
                position: row.get(2)?,
                created_at: row.get(3)?,
            })
        },
    )
    .map_err(|e| e.to_string())
}

fn query_tags(c: &Connection, experiment_id: &str) -> Result<Vec<String>, String> {
    let mut stmt = c
        .prepare("SELECT tag_name FROM tags WHERE experiment_id = ?1 ORDER BY tag_name")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![experiment_id], |row| row.get(0))
        .map_err(|e| e.to_string())?;

    let mut out = vec![];
    for row in rows {
        out.push(row.map_err(|e| e.to_string())?);
    }
    Ok(out)
}

fn query_reagents(c: &Connection, experiment_id: &str) -> Result<Vec<Reagent>, String> {
    let mut stmt = c
        .prepare(
            r#"
            SELECT id, name, mol_weight, amount, amount_unit, mmol, equiv, purity, note, position
            FROM reagents
            WHERE experiment_id = ?1
            ORDER BY position, rowid
            "#,
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![experiment_id], |row| {
            Ok(Reagent {
                id: row.get(0)?,
                name: row.get(1)?,
                mol_weight: row.get(2)?,
                amount: row.get(3)?,
                amount_unit: row.get(4)?,
                mmol: row.get(5)?,
                equiv: row.get(6)?,
                purity: row.get(7)?,
                note: row.get(8)?,
                position: row.get(9)?,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut out = vec![];
    for row in rows {
        out.push(row.map_err(|e| e.to_string())?);
    }
    Ok(out)
}

fn query_products(c: &Connection, experiment_id: &str) -> Result<Vec<Product>, String> {
    let mut stmt = c
        .prepare(
            r#"
            SELECT id, label, compound_no, name, product_type, formula, mol_weight,
                   isolated_amount, isolated_yield, nmr_yield, memo, position
            FROM products
            WHERE experiment_id = ?1
            ORDER BY position, rowid
            "#,
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![experiment_id], |row| {
            Ok(Product {
                id: row.get(0)?,
                label: row.get(1)?,
                compound_no: row.get(2)?,
                name: row.get(3)?,
                product_type: row.get(4)?,
                formula: row.get(5)?,
                mol_weight: row.get(6)?,
                isolated_amount: row.get(7)?,
                isolated_yield: row.get(8)?,
                nmr_yield: row.get(9)?,
                memo: row.get(10)?,
                position: row.get(11)?,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut out = vec![];
    for row in rows {
        out.push(row.map_err(|e| e.to_string())?);
    }
    Ok(out)
}

fn query_attachments(c: &Connection, experiment_id: &str) -> Result<Vec<Attachment>, String> {
    let mut stmt = c
        .prepare(
            r#"
            SELECT id, experiment_id, product_label, kind, file_name, file_path, note, created_at
            FROM attachments
            WHERE experiment_id = ?1
            ORDER BY created_at DESC, rowid DESC
            "#,
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![experiment_id], |row| {
            Ok(Attachment {
                id: row.get(0)?,
                experiment_id: row.get(1)?,
                product_label: row.get(2)?,
                kind: row.get(3)?,
                file_name: row.get(4)?,
                file_path: row.get(5)?,
                note: row.get(6)?,
                created_at: row.get(7)?,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut out = vec![];
    for row in rows {
        out.push(row.map_err(|e| e.to_string())?);
    }
    Ok(out)
}

fn query_attachment_by_id(c: &Connection, id: &str) -> Result<Attachment, String> {
    c.query_row(
        r#"
        SELECT id, experiment_id, product_label, kind, file_name, file_path, note, created_at
        FROM attachments
        WHERE id = ?1
        "#,
        params![id],
        |row| {
            Ok(Attachment {
                id: row.get(0)?,
                experiment_id: row.get(1)?,
                product_label: row.get(2)?,
                kind: row.get(3)?,
                file_name: row.get(4)?,
                file_path: row.get(5)?,
                note: row.get(6)?,
                created_at: row.get(7)?,
            })
        },
    )
    .map_err(|e| e.to_string())
}

fn query_tasks(c: &Connection, experiment_id: &str) -> Result<Vec<Task>, String> {
    let mut stmt = c
        .prepare(
            r#"
            SELECT id, title, status, due_date, related_product_label, note, position
            FROM tasks
            WHERE experiment_id = ?1
            ORDER BY position, rowid
            "#,
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![experiment_id], |row| {
            Ok(Task {
                id: row.get(0)?,
                title: row.get(1)?,
                status: row.get(2)?,
                due_date: row.get(3)?,
                related_product_label: row.get(4)?,
                note: row.get(5)?,
                position: row.get(6)?,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut out = vec![];
    for row in rows {
        out.push(row.map_err(|e| e.to_string())?);
    }
    Ok(out)
}

fn sanitize_filename(input: &str) -> String {
    input
        .chars()
        .map(|c| match c {
            'a'..='z' | 'A'..='Z' | '0'..='9' | '.' | '-' | '_' => c,
            _ => '_',
        })
        .collect()
}

fn attachment_kind_dir(kind: &str) -> &str {
    match kind {
        "reaction_photo" => "reaction_photo",
        "nmr" => "nmr",
        "structure" => "structure",
        "tlc" => "tlc",
        _ => "other",
    }
}

fn zip_add_path<W: Write + Seek>(
    zip: &mut ZipWriter<W>,
    path: &Path,
    base: &Path,
    options: FileOptions,
) -> Result<(), String> {
    if path.file_name().and_then(|s| s.to_str()) == Some("backups") {
        return Ok(());
    }

    let rel = path
        .strip_prefix(base)
        .map_err(|e| e.to_string())?
        .to_string_lossy()
        .replace('\\', "/");

    if path.is_file() {
        zip.start_file(rel, options).map_err(|e| e.to_string())?;
        let mut file = File::open(path).map_err(|e| e.to_string())?;
        let mut buffer = Vec::new();
        file.read_to_end(&mut buffer).map_err(|e| e.to_string())?;
        zip.write_all(&buffer).map_err(|e| e.to_string())?;
    } else if path.is_dir() {
        if !rel.is_empty() {
            zip.add_directory(format!("{}/", rel), options).map_err(|e| e.to_string())?;
        }
        for entry in fs::read_dir(path).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            zip_add_path(zip, &entry.path(), base, options)?;
        }
    }
    Ok(())
}

fn backup_info_from_path(path: &Path) -> Result<BackupInfo, String> {
    let meta = fs::metadata(path).map_err(|e| e.to_string())?;
    let modified_at = meta
        .modified()
        .ok()
        .map(|t| DateTime::<Utc>::from(t).to_rfc3339())
        .unwrap_or_default();

    Ok(BackupInfo {
        file_name: path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("backup.zip")
            .to_string(),
        file_path: path.to_string_lossy().to_string(),
        size_bytes: meta.len(),
        modified_at,
    })
}

#[tauri::command]
fn list_chemicals(state: State<AppState>) -> Result<Vec<Chemical>, String> {
    let c = conn(&state.paths)?;
    query_chemicals(&c)
}

#[tauri::command]
fn create_chemical(name: String, mol_weight: Option<f64>, cas_number: String, state: State<AppState>) -> Result<Chemical, String> {
    let clean_name = name.trim();
    if clean_name.is_empty() {
        return Err("薬品名を入力してください".to_string());
    }

    let c = conn(&state.paths)?;
    let now = now_iso();
    let chemical = Chemical {
        id: Uuid::new_v4().to_string(),
        name: clean_name.to_string(),
        mol_weight,
        cas_number: cas_number.trim().to_string(),
        created_at: now.clone(),
        updated_at: now,
    };

    c.execute(
        "INSERT INTO chemicals (id, name, mol_weight, cas_number, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![chemical.id, chemical.name, chemical.mol_weight, chemical.cas_number, chemical.created_at, chemical.updated_at],
    )
    .map_err(|e| e.to_string())?;

    Ok(chemical)
}

#[tauri::command]
fn update_chemical(id: String, name: String, mol_weight: Option<f64>, cas_number: String, state: State<AppState>) -> Result<Chemical, String> {
    let clean_name = name.trim();
    if clean_name.is_empty() {
        return Err("薬品名を入力してください".to_string());
    }

    let c = conn(&state.paths)?;
    c.execute(
        "UPDATE chemicals SET name = ?1, mol_weight = ?2, cas_number = ?3, updated_at = ?4 WHERE id = ?5",
        params![clean_name, mol_weight, cas_number.trim(), now_iso(), id],
    )
    .map_err(|e| e.to_string())?;

    query_chemical_by_id(&c, &id)
}

#[tauri::command]
fn delete_chemical(id: String, state: State<AppState>) -> Result<(), String> {
    let c = conn(&state.paths)?;
    c.execute("DELETE FROM chemicals WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn list_folders(state: State<AppState>) -> Result<Vec<LabFolder>, String> {
    let c = conn(&state.paths)?;
    query_folders(&c)
}

#[tauri::command]
fn create_folder(name: String, state: State<AppState>) -> Result<LabFolder, String> {
    let clean_name = name.trim();
    if clean_name.is_empty() {
        return Err("フォルダ名を入力してください".to_string());
    }

    let c = conn(&state.paths)?;
    let next_position: i64 = c
        .query_row("SELECT COALESCE(MAX(position), -1) + 1 FROM folders", [], |row| row.get(0))
        .unwrap_or(0);

    let folder = LabFolder {
        id: Uuid::new_v4().to_string(),
        name: clean_name.to_string(),
        position: next_position,
        created_at: now_iso(),
    };

    c.execute(
        "INSERT INTO folders (id, name, position, created_at) VALUES (?1, ?2, ?3, ?4)",
        params![folder.id, folder.name, folder.position, folder.created_at],
    )
    .map_err(|e| e.to_string())?;

    Ok(folder)
}

#[tauri::command]
fn rename_folder(id: String, name: String, state: State<AppState>) -> Result<LabFolder, String> {
    let clean_name = name.trim();
    if clean_name.is_empty() {
        return Err("フォルダ名を入力してください".to_string());
    }

    let c = conn(&state.paths)?;
    c.execute(
        "UPDATE folders SET name = ?1 WHERE id = ?2",
        params![clean_name, id],
    )
    .map_err(|e| e.to_string())?;

    query_folder_by_id(&c, &id)
}

#[tauri::command]
fn delete_folder(id: String, state: State<AppState>) -> Result<(), String> {
    let c = conn(&state.paths)?;
    c.execute(
        "UPDATE experiments SET folder_id = '' WHERE folder_id = ?1",
        params![id],
    )
    .map_err(|e| e.to_string())?;
    c.execute("DELETE FROM folders WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn move_experiment_to_folder(id: String, folder_id: String, state: State<AppState>) -> Result<(), String> {
    let c = conn(&state.paths)?;
    c.execute(
        "UPDATE experiments SET folder_id = ?1, updated_at = ?2 WHERE id = ?3",
        params![folder_id, now_iso(), id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn app_paths(state: State<AppState>) -> Result<AppPathsDto, String> {
    Ok(AppPathsDto {
        data_dir: state.paths.data_dir.to_string_lossy().to_string(),
        database_path: state.paths.database_path.to_string_lossy().to_string(),
        attachments_dir: state.paths.attachments_dir.to_string_lossy().to_string(),
        backups_dir: state.paths.backups_dir.to_string_lossy().to_string(),
    })
}

#[tauri::command]
fn create_experiment(title: Option<String>, folder_id: Option<String>, state: State<AppState>) -> Result<Experiment, String> {
    let experiment = sample_experiment(title, folder_id);
    save_experiment_to_db(&state.paths, &experiment)
}

#[tauri::command]
fn list_experiments(state: State<AppState>) -> Result<Vec<ExperimentSummary>, String> {
    let c = conn(&state.paths)?;
    let mut stmt = c
        .prepare(
            r#"
            SELECT
              e.id,
              e.folder_id,
              e.title,
              e.date,
              e.scale,
              e.solvent,
              e.updated_at,
              COUNT(p.id) as product_count,
              MAX(p.isolated_yield) as best_yield
            FROM experiments e
            LEFT JOIN products p ON p.experiment_id = e.id
            GROUP BY e.id
            ORDER BY e.date DESC, e.updated_at DESC
            "#,
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map([], |row| {
            Ok(ExperimentSummary {
                id: row.get(0)?,
                folder_id: row.get(1)?,
                title: row.get(2)?,
                date: row.get(3)?,
                scale: row.get(4)?,
                solvent: row.get(5)?,
                updated_at: row.get(6)?,
                product_count: row.get(7)?,
                best_yield: row.get(8)?,
                tag_names: vec![],
            })
        })
        .map_err(|e| e.to_string())?;

    let mut out = vec![];
    for row in rows {
        let mut s = row.map_err(|e| e.to_string())?;
        s.tag_names = query_tags(&c, &s.id)?;
        out.push(s);
    }
    Ok(out)
}

#[tauri::command]
fn load_experiment(id: String, state: State<AppState>) -> Result<Experiment, String> {
    load_experiment_from_db(&state.paths, &id)
}

#[tauri::command]
fn save_experiment(experiment: Experiment, state: State<AppState>) -> Result<Experiment, String> {
    save_experiment_to_db(&state.paths, &experiment)
}

#[tauri::command]
fn delete_experiment(id: String, state: State<AppState>) -> Result<(), String> {
    let experiment = load_experiment_from_db(&state.paths, &id)?;
    let c = conn(&state.paths)?;

    c.execute("DELETE FROM experiments WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;

    for att in experiment.attachments {
        let path = PathBuf::from(att.file_path);
        if path.exists() {
            let _ = fs::remove_file(path);
        }
    }

    Ok(())
}

#[tauri::command]
fn import_attachment(
    experiment_id: String,
    product_label: Option<String>,
    kind: String,
    source_path: String,
    note: String,
    state: State<AppState>,
) -> Result<Attachment, String> {
    let source = PathBuf::from(&source_path);
    if !source.exists() {
        return Err(format!("ファイルが見つかりません: {}", source_path));
    }

    let original_name = source
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or_else(|| "ファイル名を取得できませんでした".to_string())?;

    let id = Uuid::new_v4().to_string();
    let dir_name = attachment_kind_dir(&kind);
    let target_dir = state.paths.attachments_dir.join(dir_name);
    fs::create_dir_all(&target_dir).map_err(|e| e.to_string())?;

    let label = product_label.clone().unwrap_or_else(|| "experiment".to_string());
    let safe_name = sanitize_filename(original_name);
    let file_name = format!(
        "{}_{}_{}_{}",
        sanitize_filename(&experiment_id),
        sanitize_filename(&label),
        &id[..8],
        safe_name
    );

    let target_path = target_dir.join(file_name);
    fs::copy(&source, &target_path).map_err(|e| e.to_string())?;

    let attachment = Attachment {
        id,
        experiment_id: experiment_id.clone(),
        product_label,
        kind,
        file_name: original_name.to_string(),
        file_path: target_path.to_string_lossy().to_string(),
        note,
        created_at: now_iso(),
    };

    let c = conn(&state.paths)?;
    c.execute(
        r#"
        INSERT INTO attachments
          (id, experiment_id, product_label, kind, file_name, file_path, note, created_at)
        VALUES
          (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
        "#,
        params![
            attachment.id,
            attachment.experiment_id,
            attachment.product_label,
            attachment.kind,
            attachment.file_name,
            attachment.file_path,
            attachment.note,
            attachment.created_at
        ],
    )
    .map_err(|e| e.to_string())?;

    Ok(attachment)
}

#[tauri::command]
fn update_attachment_note(id: String, note: String, state: State<AppState>) -> Result<Attachment, String> {
    let c = conn(&state.paths)?;
    c.execute(
        "UPDATE attachments SET note = ?1 WHERE id = ?2",
        params![note, id],
    )
    .map_err(|e| e.to_string())?;

    query_attachment_by_id(&c, &id)
}

#[tauri::command]
fn delete_attachment(id: String, state: State<AppState>) -> Result<(), String> {
    let c = conn(&state.paths)?;

    let path: Option<String> = c
        .query_row(
            "SELECT file_path FROM attachments WHERE id = ?1",
            params![id],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?;

    c.execute("DELETE FROM attachments WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;

    if let Some(path) = path {
        let path = PathBuf::from(path);
        if path.exists() {
            let _ = fs::remove_file(path);
        }
    }

    Ok(())
}

#[tauri::command]
fn attachment_data_url(id: String, state: State<AppState>) -> Result<String, String> {
    let c = conn(&state.paths)?;
    let path: String = c
        .query_row(
            "SELECT file_path FROM attachments WHERE id = ?1",
            params![id],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?;

    let path_buf = PathBuf::from(path);
    let bytes = fs::read(&path_buf).map_err(|e| e.to_string())?;
    let mime = mime_guess::from_path(&path_buf)
        .first_or_octet_stream()
        .to_string();

    let encoded = general_purpose::STANDARD.encode(bytes);
    Ok(format!("data:{};base64,{}", mime, encoded))
}

#[tauri::command]
fn task_library(state: State<AppState>) -> Result<Vec<TaskLibraryItem>, String> {
    let c = conn(&state.paths)?;
    let mut stmt = c
        .prepare(
            r#"
            SELECT
              t.id,
              t.experiment_id,
              e.title,
              e.date,
              t.title,
              t.status,
              t.due_date,
              t.related_product_label,
              t.note,
              t.position
            FROM tasks t
            JOIN experiments e ON e.id = t.experiment_id
            ORDER BY
              CASE t.status
                WHEN 'todo' THEN 0
                WHEN 'doing' THEN 1
                WHEN 'done' THEN 2
                ELSE 3
              END,
              CASE WHEN t.due_date = '' THEN 1 ELSE 0 END,
              t.due_date ASC,
              e.date DESC,
              t.position ASC
            "#,
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map([], |row| {
            Ok(TaskLibraryItem {
                task_id: row.get(0)?,
                experiment_id: row.get(1)?,
                experiment_title: row.get(2)?,
                experiment_date: row.get(3)?,
                experiment_tags: vec![],
                title: row.get(4)?,
                status: row.get(5)?,
                due_date: row.get(6)?,
                related_product_label: row.get(7)?,
                note: row.get(8)?,
                position: row.get(9)?,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut out = vec![];
    for row in rows {
        let mut item = row.map_err(|e| e.to_string())?;
        item.experiment_tags = query_tags(&c, &item.experiment_id)?;
        out.push(item);
    }

    Ok(out)
}

#[tauri::command]
fn product_library(state: State<AppState>) -> Result<Vec<ProductLibraryItem>, String> {
    let c = conn(&state.paths)?;
    let mut stmt = c
        .prepare(
            r#"
            SELECT
              p.id,
              p.experiment_id,
              e.title,
              e.date,
              p.label,
              p.compound_no,
              p.name,
              p.product_type,
              p.formula,
              p.mol_weight,
              p.isolated_amount,
              p.isolated_yield,
              p.nmr_yield,
              (
                SELECT COUNT(*)
                FROM attachments a
                WHERE a.experiment_id = p.experiment_id
                  AND a.product_label = p.label
              ) as attachment_count,
              p.memo
            FROM products p
            JOIN experiments e ON e.id = p.experiment_id
            ORDER BY e.date DESC, e.updated_at DESC, p.position ASC
            "#,
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map([], |row| {
            Ok(ProductLibraryItem {
                product_id: row.get(0)?,
                experiment_id: row.get(1)?,
                experiment_title: row.get(2)?,
                experiment_date: row.get(3)?,
                experiment_tags: vec![],
                label: row.get(4)?,
                compound_no: row.get(5)?,
                name: row.get(6)?,
                product_type: row.get(7)?,
                formula: row.get(8)?,
                mol_weight: row.get(9)?,
                isolated_amount: row.get(10)?,
                isolated_yield: row.get(11)?,
                nmr_yield: row.get(12)?,
                attachment_count: row.get(13)?,
                memo: row.get(14)?,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut out = vec![];
    for row in rows {
        let mut item = row.map_err(|e| e.to_string())?;
        item.experiment_tags = query_tags(&c, &item.experiment_id)?;
        out.push(item);
    }

    Ok(out)
}

#[tauri::command]
fn create_backup(state: State<AppState>) -> Result<BackupInfo, String> {
    fs::create_dir_all(&state.paths.backups_dir).map_err(|e| e.to_string())?;

    let file_name = format!("labnote_backup_{}.zip", Utc::now().format("%Y%m%d_%H%M%S"));
    let backup_path = state.paths.backups_dir.join(file_name);
    let backup_file = File::create(&backup_path).map_err(|e| e.to_string())?;

    let mut zip = ZipWriter::new(backup_file);
    let options = FileOptions::default().compression_method(CompressionMethod::Deflated);

    if state.paths.database_path.exists() {
        zip_add_path(&mut zip, &state.paths.database_path, &state.paths.data_dir, options)?;
    }

    if state.paths.attachments_dir.exists() {
        zip_add_path(&mut zip, &state.paths.attachments_dir, &state.paths.data_dir, options)?;
    }

    zip.finish().map_err(|e| e.to_string())?;

    backup_info_from_path(&backup_path)
}

#[tauri::command]
fn list_backups(state: State<AppState>) -> Result<Vec<BackupInfo>, String> {
    fs::create_dir_all(&state.paths.backups_dir).map_err(|e| e.to_string())?;

    let mut out = vec![];
    for entry in fs::read_dir(&state.paths.backups_dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        if path.extension().and_then(|s| s.to_str()) == Some("zip") {
            out.push(backup_info_from_path(&path)?);
        }
    }

    out.sort_by(|a, b| b.modified_at.cmp(&a.modified_at));
    Ok(out)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let paths = init_paths().expect("failed to initialize LabNote data directory and SQLite database");

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(move |app| {
            app.manage(AppState {
                paths: paths.clone(),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_paths,
            list_chemicals,
            create_chemical,
            update_chemical,
            delete_chemical,
            list_folders,
            create_folder,
            rename_folder,
            delete_folder,
            move_experiment_to_folder,
            create_experiment,
            list_experiments,
            load_experiment,
            save_experiment,
            delete_experiment,
            import_attachment,
            update_attachment_note,
            delete_attachment,
            attachment_data_url,
            product_library,
            task_library,
            create_backup,
            list_backups
        ])
        .run(tauri::generate_context!())
        .expect("error while running LabNote");
}

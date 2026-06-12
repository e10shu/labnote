# LabNote Tauri

Windowsローカル用の電子実験ノートです。

## 入っている機能

- 実験の新規作成・編集・削除
- SQLite保存
- 試薬・等量テーブル
- 反応写真のアップロード
- 生成物カードを複数追加
- 生成物ラベル `P-01`, `BP-01`, `SM-01` など
- 生成物ごとの単離収率・NMR収率
- NMR画像・TLC画像・構造式画像の添付
- 収率まとめ表
- ハッシュタグ管理
- タスク管理
- 実験データのJSON出力

## 保存場所

初回起動時に以下のようなフォルダを作ります。

```text
Documents/
└─ LabNoteData/
   ├─ labnote.sqlite
   └─ attachments/
      ├─ reaction_photo/
      ├─ nmr/
      ├─ structure/
      ├─ tlc/
      └─ other/
```

画像はSQLiteに直接入れず、`attachments` にコピーします。
SQLiteにはファイルパスと実験・生成物ラベルの紐づけだけを保存します。

## 起動方法

必要なもの：

- Node.js
- Rust
- Windowsの場合は Microsoft Edge WebView2 Runtime

```bash
npm install
npm run tauri:dev
```

## ビルド

```bash
npm run tauri:build
```



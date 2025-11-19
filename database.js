// database.js (MySQL対応)
const mysql = require('mysql2/promise');
// const path = require('path'); // リモートDB接続では不要

let dbConnection; 

/**
 * 環境変数から接続情報を取得し、MySQLデータベースに接続します。
 */
async function initializeDatabase() {
    try {
        const connection = await mysql.createConnection({
            host: process.env.DB_HOST || 'localhost',
            user: process.env.DB_USER || 'root',
            password: process.env.DB_PASSWORD || 'your_root_password', 
            database: process.env.DB_DATABASE || 'calendar_app' 
        });
        
        dbConnection = connection;

        // ユーザーテーブルの作成 (MySQL構文)
        await dbConnection.execute(`
            CREATE TABLE IF NOT EXISTS users (
                id INT AUTO_INCREMENT PRIMARY KEY,
                username VARCHAR(255) UNIQUE NOT NULL,
                password_hash VARCHAR(255) NOT NULL
            );
        `);

        // タスクテーブルの作成 (MySQL構文)
        await dbConnection.execute(`
            CREATE TABLE IF NOT EXISTS tasks (
                id INT AUTO_INCREMENT PRIMARY KEY,
                title VARCHAR(255) NOT NULL,
                date DATE NOT NULL,
                description TEXT,
                user_id INT NOT NULL,
                FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
            );
        `);

        console.log("Database initialized successfully with MySQL.");
        return dbConnection;

    } catch (error) {
        console.error("Failed to connect or initialize MySQL database:", error);
        throw error;
    }
}

// データ操作ラッパー関数 (SQLiteのメソッド名に合わせてserver.jsとの互換性を保つ)
async function all(sql, params) {
    const [rows] = await dbConnection.execute(sql, params); 
    return rows;
}

async function get(sql, params) {
    const [rows] = await dbConnection.execute(sql, params);
    return rows[0]; 
}

async function run(sql, params) {
    await dbConnection.execute(sql, params);
}


module.exports = { initializeDatabase, all, get, run };
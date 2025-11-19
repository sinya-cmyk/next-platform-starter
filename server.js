// server.js
const express = require('express');
const session = require('express-session');
const bcrypt = require('bcrypt');
const moment = require('moment'); // 日付操作ライブラリ
const { initializeDatabase, all, get, run } = require('./database'); // MySQL対応版のDB関数をインポート

// 環境変数からPORTを取得し、なければ3000を使う
const PORT = process.env.PORT || 3000; 
const app = express();

let db; // データベース接続オブジェクト

// EJSの代わりにPugテンプレートエンジンを使用
app.set('view engine', 'pug');
app.set('views', path.join(__dirname, 'views'));

// ミドルウェア
app.use(express.urlencoded({ extended: true }));
app.use(express.static('public')); 
app.use(session({
    secret: 'super-secret-key', // セッションIDを暗号化するための鍵
    resave: false,
    saveUninitialized: false,
    cookie: { secure: false } // 開発環境ではfalse。本番環境(https)ではtrue
}));

// 認証チェックミドルウェア
const requireLogin = (req, res, next) => {
    if (req.session.userId) {
        next();
    } else {
        res.redirect('/login');
    }
};

// =======================================================
// データベース関連の関数 (generateCalendar)
// =======================================================

const generateCalendar = async (year, month, userId) => {
    // moment.jsの月は0から始まるため、-1する
    const startOfMonth = moment([year, month - 1]);
    
    // DBクエリに使用する期間 (この関数はMySQL対応のdb.allを使用します)
    const startDate = startOfMonth.clone().startOf('month').format('YYYY-MM-DD');
    const endDate = startOfMonth.clone().endOf('month').format('YYYY-MM-DD');

    const tasks = await all(
        `SELECT * FROM tasks WHERE date BETWEEN ? AND ? AND user_id = ? ORDER BY date`, 
        [startDate, endDate, userId]
    );

    // タスクを日付をキーとして整理
    const tasksByDate = tasks.reduce((acc, task) => {
        const dateKey = task.date;
        if (!acc[dateKey]) {
            acc[dateKey] = [];
        }
        acc[dateKey].push(task);
        return acc;
    }, {});
    
    // カレンダーの日付グリッド生成 (6週間 = 42日)
    const calendarDays = [];
    let currentDay = moment(startOfMonth).startOf('week');

    for (let i = 0; i < 42; i++) {
        const dateKey = currentDay.format('YYYY-MM-DD');
        calendarDays.push({
            date: dateKey,
            dayOfMonth: currentDay.date(),
            isCurrentMonth: currentDay.month() === startOfMonth.month(),
            isToday: currentDay.isSame(moment(), 'day'),
            tasks: tasksByDate[dateKey] || [] 
        });
        currentDay.add(1, 'day');
    }

    // テンプレートに渡す最終オブジェクト
    return {
        year: year,
        monthName: startOfMonth.format('MMMM'),
        month: month,
        days: calendarDays,
        prevMonth: moment(startOfMonth).subtract(1, 'month').format('YYYY/MM'),
        nextMonth: moment(startOfMonth).add(1, 'month').format('YYYY/MM')
    };
};

// =======================================================
// ルーティング
// =======================================================

// ルート ('/') へアクセスした場合、現在の年月のカレンダーにリダイレクト
app.get('/', requireLogin, (req, res) => {
    const today = moment();
    res.redirect(`/${today.format('YYYY/MM')}`);
});

// カレンダー表示 (YYYY/MM)
app.get('/:year/:month', requireLogin, async (req, res) => {
    const year = parseInt(req.params.year);
    const month = parseInt(req.params.month);
    
    if (isNaN(year) || isNaN(month) || month < 1 || month > 12) {
        return res.status(400).send('Invalid date format');
    }

    try {
        const calendarData = await generateCalendar(year, month, req.session.userId);
        res.render('calendar', { 
            title: `${calendarData.monthName} ${calendarData.year} カレンダー`,
            calendar: calendarData,
            moment: moment // momentライブラリをテンプレートで使用するために渡す
        });
    } catch (error) {
        console.error(error);
        res.status(500).send("Error generating calendar.");
    }
});

// =======================================================
// 認証ルート
// =======================================================

app.get('/signup', (req, res) => {
    res.render('auth', { isLogin: false, error: req.session.error, title: 'サインアップ' });
    req.session.error = null;
});

app.post('/signup', async (req, res) => {
    const { username, password } = req.body;
    if (!username || !password) {
        req.session.error = "ユーザー名とパスワードを入力してください。";
        return res.redirect('/signup');
    }

    try {
        const passwordHash = await bcrypt.hash(password, 10);
        await run('INSERT INTO users (username, password_hash) VALUES (?, ?)', [username, passwordHash]);
        res.redirect('/login');
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY' || (error.message && error.message.includes('UNIQUE constraint failed'))) {
            req.session.error = "このユーザー名は既に使われています。";
        } else {
            console.error("Signup error:", error);
            req.session.error = "サインアップ中にエラーが発生しました。";
        }
        res.redirect('/signup');
    }
});

app.get('/login', (req, res) => {
    res.render('auth', { isLogin: true, error: req.session.error, title: 'ログイン' });
    req.session.error = null;
});

app.post('/login', async (req, res) => {
    const { username, password } = req.body;
    if (!username || !password) {
        req.session.error = "ユーザー名とパスワードを入力してください。";
        return res.redirect('/login');
    }

    try {
        const user = await get('SELECT * FROM users WHERE username = ?', [username]);
        if (user && await bcrypt.compare(password, user.password_hash)) {
            req.session.userId = user.id;
            res.redirect('/');
        } else {
            req.session.error = "ユーザー名またはパスワードが正しくありません。";
            res.redirect('/login');
        }
    } catch (error) {
        console.error("Login error:", error);
        req.session.error = "ログイン中にエラーが発生しました。";
        res.redirect('/login');
    }
});

app.get('/logout', (req, res) => {
    req.session.destroy(err => {
        if (err) {
            return res.redirect('/');
        }
        res.redirect('/login');
    });
});


// =======================================================
// タスク操作ルート
// =======================================================

// 予定の新規追加
app.post('/add-task', requireLogin, async (req, res) => {
    const { date, title, description } = req.body;
    const userId = req.session.userId;
    
    if (!date || !title) {
        return res.status(400).send("日付とタイトルは必須です。");
    }

    try {
        await run('INSERT INTO tasks (date, title, description, user_id) VALUES (?, ?, ?, ?)', [date, title, description, userId]);
        
        // 追加後のカレンダー表示に戻る
        const [year, month] = date.split('-').slice(0, 2);
        res.redirect(`/${year}/${month}`);
    } catch (error) {
        console.error("Add task error:", error);
        res.status(500).send("Failed to add task.");
    }
});

// 予定の編集
app.post('/edit-task', requireLogin, async (req, res) => {
    const { id, date, title, description, currentYear, currentMonth } = req.body;
    const userId = req.session.userId;
    
    if (!id || !date || !title) {
        return res.status(400).send("ID、日付、タイトルは必須です。");
    }

    try {
        await run('UPDATE tasks SET date = ?, title = ?, description = ? WHERE id = ? AND user_id = ?', 
            [date, title, description, id, userId]
        );
        // 編集後のカレンダー表示に戻る
        res.redirect(`/${currentYear}/${currentMonth}`);
    } catch (error) {
        console.error("Edit task error:", error);
        res.status(500).send("Failed to edit task.");
    }
});

// 予定の削除
app.post('/delete-task', requireLogin, async (req, res) => {
    const { id, currentYear, currentMonth } = req.body;
    const userId = req.session.userId;
    
    if (!id) {
        return res.status(400).send("IDは必須です。");
    }

    try {
        // ユーザーIDもチェックし、他のユーザーのタスクを削除できないようにする
        await run('DELETE FROM tasks WHERE id = ? AND user_id = ?', [id, userId]);
        // 削除後のカレンダー表示に戻る
        res.redirect(`/${currentYear}/${currentMonth}`);
    } catch (error) {
        console.error("Delete task error:", error);
        res.status(500).send("Failed to delete task.");
    }
});

// 日付ごとのタスクを取得するAPIエンドポイント (モーダルで使用)
app.get('/api/tasks/:date', requireLogin, async (req, res) => {
    const date = req.params.date;
    const userId = req.session.userId;
    
    try {
        const tasks = await all('SELECT * FROM tasks WHERE date = ? AND user_id = ?', [date, userId]);
        res.json(tasks);
    } catch (error) {
        console.error("API task fetch error:", error);
        res.status(500).json({ error: "Failed to fetch tasks" });
    }
});


// サーバー起動処理
const startServer = async () => {
    try {
        db = await initializeDatabase();
        app.listen(PORT, () => {
            console.log(`Server listening on port ${PORT}`);
        });
    } catch (error) {
        console.error("Server failed to start:", error);
        process.exit(1);
    }
};

startServer();

// モジュールのインポートのためにパスモジュールを追加
const path = require('path');

// `serverless-express`などで利用するため、appオブジェクトをエクスポート
module.exports = app;
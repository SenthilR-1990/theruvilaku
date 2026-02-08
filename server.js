const express = require("express");
const mysql = require("mysql2");
const multer = require("multer");
const session = require("express-session");
const path = require("path");
const fs = require("fs");

const app = express();

/* ================= BASIC ================= */
app.use(express.urlencoded({extended:true}));
app.use(express.json());

app.use(session({
    secret:"cms-workflow-secret",
    resave:false,
    saveUninitialized:false
}));

/* ================= ENSURE UPLOAD FOLDER ================= */
if(!fs.existsSync("uploads")) fs.mkdirSync("uploads");

/* ================= FILE STORAGE (MUST BE BEFORE ROUTES) ================= */
const storage = multer.diskStorage({
    destination:(req,file,cb)=>cb(null,"uploads/"),
    filename:(req,file,cb)=>cb(null,Date.now()+path.extname(file.originalname))
});
const upload = multer({storage});

/* ================= DATABASE ================= */
const db = mysql.createConnection({
    host:"localhost",
    user:"root",
    password:"Biometric@123",
    database:"streetlamp",
    charset:"utf8mb4"
});

db.connect(err=>{
    if(err) console.log("DB ERROR:",err);
    else console.log("✅ MySQL Connected");
});

/* ================= AUTH ================= */
function auth(role){
    return (req,res,next)=>{
        if(!req.session.user || req.session.role!==role)
            return res.redirect("/");
        next();
    };
}

/* ================= LOGIN ================= */
app.post("/login",(req,res)=>{
    const {username,password}=req.body;

    db.query(
        "SELECT id,role FROM users WHERE username=? AND password=?",
        [username,password],
        (err,result)=>{
            if(err || result.length===0) return res.redirect("/?error=1");

            req.session.user=username;
            req.session.userId=result[0].id;
            req.session.role=result[0].role;

            if(result[0].role==="admin") res.redirect("/admin.html");
            else if(result[0].role==="uploader") res.redirect("/uploader.html");
            else if(result[0].role==="approver") res.redirect("/approver.html");
            else res.redirect("/user.html");
        }
    );
});

/* ================= LOGOUT ================= */
app.get("/logout",(req,res)=>req.session.destroy(()=>res.redirect("/")));

/* ================= REGISTER ================= */
app.post("/register",(req,res)=>{
    const {name,username,password,phone,email,age,occupation}=req.body;

    db.query(
        "INSERT INTO users(name,username,password,phone,email,age,occupation) VALUES(?,?,?,?,?,?,?)",
        [name,username,password,phone,email,age,occupation],
        err=>{
            if(err) return res.send("Registration failed");
            res.redirect("/?registered=1");
        }
    );
});

/* ================= ADMIN STATS ================= */
app.get("/adminStats", auth("admin"), (req,res)=>{
    db.query(`
        SELECT
        (SELECT COUNT(*) FROM users) users,
        (SELECT COUNT(*) FROM news WHERE status='pending') pending,
        (SELECT COUNT(*) FROM news WHERE status='approved') approved,
        (SELECT COUNT(*) FROM news WHERE status='rejected') rejected
    `,(err,result)=>res.json({summary:result[0]}));
});

/* ================= ADMIN USERS ================= */
app.get("/adminUsers", auth("admin"), (req,res)=>{
    db.query("SELECT id,username,role FROM users ORDER BY id DESC",
    (err,rows)=>res.json(rows||[]));
});

app.delete("/deleteUser/:id", auth("admin"), (req,res)=>{
    db.query("DELETE FROM users WHERE id=?", [req.params.id],
    err=>res.json({ok:!err}));
});

app.post("/changeRole/:id", auth("admin"), (req,res)=>{
    db.query("UPDATE users SET role=? WHERE id=?",
    [req.body.role,req.params.id],
    err=>res.json({ok:!err}));
});

/* ================= ADMIN NEWS ================= */
app.get("/allNews", auth("admin"), (req,res)=>{
    db.query("SELECT * FROM news ORDER BY id DESC",(e,r)=>res.json(r));
});

app.delete("/deleteNews/:id", auth("admin"), (req,res)=>{
    db.query("UPDATE news SET status='deleted' WHERE id=?",
    [req.params.id],
    err=>res.json({ok:!err}));
});

app.post("/sendCorrection/:id", auth("admin"), (req,res)=>{
    const {title,description}=req.body;
    db.query(
        "UPDATE news SET title=?, description=?, status='correction', approved_at=NULL WHERE id=?",
        [title,description,req.params.id],
        err=>res.json({ok:!err})
    );
});

/* ================= UPLOADER ================= */
app.post("/uploadNews", auth("uploader"), upload.single("image"), (req,res)=>{
    const {category,header,title,description}=req.body;
    const image=req.file?req.file.filename:null;

    db.query(
        "INSERT INTO news(category,header,title,description,image,status,uploaded_by) VALUES(?,?,?,?,?,'pending',?)",
        [category,header,title,description,image,req.session.userId],
        ()=>res.redirect("/uploader.html?uploaded=1")
    );
});

app.get("/uploaderCorrections", auth("uploader"), (req,res)=>{
    db.query("SELECT * FROM news WHERE status='correction' ORDER BY id DESC",
    (err,rows)=>res.json(rows||[]));
});

app.get("/uploaderDeleted", auth("uploader"), (req,res)=>{
    db.query("SELECT * FROM news WHERE status='deleted' ORDER BY id DESC",
    (err,rows)=>res.json(rows||[]));
});

app.post("/resubmit/:id", auth("uploader"), upload.single("image"), (req,res)=>{
    const {category,header,title,description}=req.body;

    let sql, params;

    if(req.file){
        sql=`UPDATE news SET category=?,header=?,title=?,description=?,image=?,status='pending' WHERE id=?`;
        params=[category,header,title,description,req.file.filename,req.params.id];
    }else{
        sql=`UPDATE news SET category=?,header=?,title=?,description=?,status='pending' WHERE id=?`;
        params=[category,header,title,description,req.params.id];
    }

    db.query(sql,params,err=>{
        if(err) return res.send("Update failed");
        res.redirect("/uploader.html?resubmitted=1");
    });
});

/* ================= APPROVER ================= */
app.get("/pending", auth("approver"), (req,res)=>{
    db.query("SELECT * FROM news WHERE status='pending' ORDER BY id DESC",
    (err,rows)=>res.json(rows));
});

app.get("/approve/:id", auth("approver"), (req,res)=>{
    db.query(
        "UPDATE news SET status='approved', approved_at=NOW(), approved_by=? WHERE id=?",
        [req.session.userId, req.params.id],
        ()=>res.redirect("/approver.html")
    );
});

app.get("/reject/:id", auth("approver"), (req,res)=>{
    db.query(
        "UPDATE news SET status='rejected', approved_at=NOW(), approved_by=? WHERE id=?",
        [req.session.userId, req.params.id],
        ()=>res.redirect("/approver.html")
    );
});

/* ================= NEWS PUBLIC ================= */
app.get("/news/:id",(req,res)=>{
    db.query("SELECT * FROM news WHERE id=?",[req.params.id],
    (err,row)=>res.json(row[0]||null));
});

app.get("/news",(req,res)=>{
    const page=parseInt(req.query.page)||1;
    const limit=5;
    const offset=(page-1)*limit;

    db.query(
        "SELECT * FROM news WHERE status='approved' ORDER BY id DESC LIMIT ? OFFSET ?",
        [limit,offset],
        (err,rows)=>res.json(rows)
    );
});

/* ================= COMMENTS ================= */
app.post("/addComment",(req,res)=>{
    if(!req.session.user) return res.json({ok:false});
    const {news_id,comment}=req.body;

    db.query(
        "INSERT INTO comments(news_id,username,comment) VALUES(?,?,?)",
        [news_id,req.session.user,comment],
        err=>res.json({ok:!err})
    );
});

app.get("/comments/:id",(req,res)=>{
    db.query("SELECT * FROM comments WHERE news_id=? ORDER BY id DESC",
    [req.params.id],
    (err,rows)=>res.json(rows));
});

/* ================= STATIC ================= */
app.use("/uploads",express.static(path.join(__dirname,"uploads")));
app.use(express.static("public"));

/* ================= SERVER ================= */
app.listen(3000,()=>console.log("🚀 http://localhost:3000"));

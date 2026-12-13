using System.Security.Claims;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Http.Features;
using Promptly;

// ------------------------------------------------------------------
//  Promptly - yapay zeka videoları için dikey video akışı platformu
// ------------------------------------------------------------------

const long MaxUploadBytes = 250L * 1024 * 1024;           // en fazla 250 MB video
const long BodyLimit = MaxUploadBytes + 2L * 1024 * 1024;  // form alanları için pay
var allowedExt = new HashSet<string> { ".mp4", ".webm", ".mov", ".m4v" };

var builder = WebApplication.CreateBuilder(args);

builder.WebHost.ConfigureKestrel(o => o.Limits.MaxRequestBodySize = BodyLimit);
builder.Services.Configure<FormOptions>(o => o.MultipartBodyLengthLimit = BodyLimit);

builder.Services
    .AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme)
    .AddCookie(o =>
    {
        o.Cookie.Name = "promptly.auth";
        o.Cookie.HttpOnly = true;
        o.Cookie.SameSite = SameSiteMode.Lax;
        o.ExpireTimeSpan = TimeSpan.FromDays(14);
        o.SlidingExpiration = true;
        // Giriş gerekiyorsa sayfaya yönlendirme yapma, sadece 401 dön (arayüz kendisi halleder).
        o.Events.OnRedirectToLogin = ctx =>
        {
            ctx.Response.StatusCode = StatusCodes.Status401Unauthorized;
            return Task.CompletedTask;
        };
        o.Events.OnRedirectToAccessDenied = ctx =>
        {
            ctx.Response.StatusCode = StatusCodes.Status403Forbidden;
            return Task.CompletedTask;
        };
    });
builder.Services.AddAuthorization();

var app = builder.Build();

// Veritabanı ve yükleme klasörü
var dataDir = Path.Combine(app.Environment.ContentRootPath, "data");
Directory.CreateDirectory(dataDir);
var db = new Db(Path.Combine(dataDir, "promptly.db"));
db.Init();

var uploadsDir = Path.Combine(app.Environment.WebRootPath, "uploads");
Directory.CreateDirectory(uploadsDir);

app.UseDefaultFiles();   // / -> /index.html
app.UseStaticFiles();    // wwwroot (yüklenen videolar da buradan sunulur; Range desteği hazır)
app.UseAuthentication();
app.UseAuthorization();

var api = app.MapGroup("/api");

// ---------------------------- Hesap ----------------------------

api.MapPost("/register", async (AuthReq req, HttpContext ctx) =>
{
    var username = (req.Username ?? "").Trim();
    var password = req.Password ?? "";

    if (!Util.UsernameOk(username))
        return Results.BadRequest(new { error = "Kullanıcı adı 3-20 karakter olmalı (harf, rakam ve alt çizgi)." });
    if (password.Length < 6)
        return Results.BadRequest(new { error = "Şifre en az 6 karakter olmalı." });

    var taken = Convert.ToInt64(db.Scalar("SELECT COUNT(*) FROM users WHERE username = @u", ("@u", username)));
    if (taken > 0)
        return Results.Json(new { error = "Bu kullanıcı adı alınmış." }, statusCode: 409);

    var id = Convert.ToInt64(db.Scalar(
        "INSERT INTO users (username, password_hash, created_at) VALUES (@u, @p, @c) RETURNING id",
        ("@u", username), ("@p", Util.HashPassword(password)), ("@c", Util.Now())));

    await Util.SignIn(ctx, id, username);
    return Results.Ok(new { id, username });
});

api.MapPost("/login", async (AuthReq req, HttpContext ctx) =>
{
    var rows = db.Query(
        "SELECT id, username, password_hash FROM users WHERE username = @u",
        r => (Id: r.GetInt64(0), Name: r.GetString(1), Hash: r.GetString(2)),
        ("@u", (req.Username ?? "").Trim()));

    if (rows.Count == 0 || !Util.VerifyPassword(req.Password ?? "", rows[0].Hash))
        return Results.Json(new { error = "Kullanıcı adı veya şifre hatalı." }, statusCode: 401);

    await Util.SignIn(ctx, rows[0].Id, rows[0].Name);
    return Results.Ok(new { id = rows[0].Id, username = rows[0].Name });
});

api.MapPost("/logout", async (HttpContext ctx) =>
{
    await ctx.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
    return Results.Ok(new { ok = true });
});

api.MapGet("/me", (ClaimsPrincipal user) =>
{
    var id = Util.UserId(user);
    if (id == null)
        return Results.Ok(new { loggedIn = false });
    return Results.Ok(new { loggedIn = true, id = id.Value, username = user.Identity?.Name });
});

api.MapGet("/users/{username}", (string username) =>
{
    var rows = db.Query(
        @"SELECT u.id, u.username, u.created_at,
                 (SELECT COUNT(*) FROM videos v WHERE v.user_id = u.id),
                 (SELECT COUNT(*) FROM video_likes l JOIN videos v ON v.id = l.video_id WHERE v.user_id = u.id)
          FROM users u WHERE u.username = @u",
        r => new ProfileDto(r.GetInt64(0), r.GetString(1), r.GetString(2), r.GetInt64(3), r.GetInt64(4)),
        ("@u", username));

    if (rows.Count == 0)
        return Results.NotFound(new { error = "Kullanıcı bulunamadı." });
    return Results.Ok(rows[0]);
});

// ---------------------------- Videolar ----------------------------

// Akış: /api/videos?sort=new|top&offset=0&limit=8&user=ad
api.MapGet("/videos", (HttpRequest req, ClaimsPrincipal user) =>
{
    var me = Util.UserId(user) ?? 0L;

    var offset = int.TryParse(req.Query["offset"].ToString(), out var o) ? Math.Max(o, 0) : 0;
    var limit = int.TryParse(req.Query["limit"].ToString(), out var l) ? Math.Clamp(l, 1, 30) : 8;
    var uname = req.Query["user"].ToString().Trim();
    object? userFilter = uname.Length == 0 ? null : uname;
    var order = req.Query["sort"].ToString() == "top" ? "like_count DESC, v.id DESC" : "v.id DESC";

    var sql = Util.VideoSelect +
              " WHERE (@user IS NULL OR u.username = @user) ORDER BY " + order +
              " LIMIT @limit OFFSET @offset";

    var list = db.Query(sql, Util.MapVideo,
        ("@me", me), ("@user", userFilter), ("@limit", limit), ("@offset", offset));
    return Results.Ok(list);
});

api.MapGet("/videos/{id:long}", (long id, ClaimsPrincipal user) =>
{
    var me = Util.UserId(user) ?? 0L;
    var rows = db.Query(Util.VideoSelect + " WHERE v.id = @id", Util.MapVideo, ("@me", me), ("@id", id));
    if (rows.Count == 0)
        return Results.NotFound(new { error = "Video bulunamadı." });
    return Results.Ok(rows[0]);
});

// Video yükleme (multipart/form-data: file, title, description, tool, confirm)
api.MapPost("/videos", async (HttpRequest req, ClaimsPrincipal user) =>
{
    var me = Util.UserId(user)!.Value;

    if (!req.HasFormContentType)
        return Results.BadRequest(new { error = "Geçersiz istek." });

    var form = await req.ReadFormAsync();
    var file = form.Files.GetFile("file");
    var title = form["title"].ToString().Trim();
    var description = form["description"].ToString().Trim();
    var tool = form["tool"].ToString().Trim();

    if (form["confirm"].ToString() != "true")
        return Results.BadRequest(new { error = "Videonun yapay zekâ ile üretildiğini ve paylaşma hakkına sahip olduğunu onaylamalısın." });
    if (file == null || file.Length == 0)
        return Results.BadRequest(new { error = "Bir video dosyası seç." });
    if (file.Length > MaxUploadBytes)
        return Results.BadRequest(new { error = "Dosya çok büyük (en fazla 250 MB)." });
    if (title.Length == 0 || title.Length > 100)
        return Results.BadRequest(new { error = "Başlık 1-100 karakter olmalı." });
    if (description.Length > 500)
        return Results.BadRequest(new { error = "Açıklama en fazla 500 karakter olabilir." });
    if (tool.Length > 40)
        return Results.BadRequest(new { error = "Araç adı çok uzun." });

    var ext = Path.GetExtension(file.FileName).ToLowerInvariant();
    if (!allowedExt.Contains(ext))
        return Results.BadRequest(new { error = "Sadece mp4, webm, mov veya m4v dosyaları yüklenebilir." });

    var fileName = Guid.NewGuid().ToString("N") + ext;
    await using (var fs = File.Create(Path.Combine(uploadsDir, fileName)))
    {
        await file.CopyToAsync(fs);
    }

    var id = Convert.ToInt64(db.Scalar(
        @"INSERT INTO videos (user_id, title, description, tool, file_name, created_at)
          VALUES (@u, @t, @d, @tool, @f, @c) RETURNING id",
        ("@u", me), ("@t", title), ("@d", description), ("@tool", tool), ("@f", fileName), ("@c", Util.Now())));

    return Results.Ok(new { id });
}).RequireAuthorization();

api.MapDelete("/videos/{id:long}", (long id, ClaimsPrincipal user) =>
{
    var me = Util.UserId(user)!.Value;
    var rows = db.Query(
        "SELECT user_id, file_name FROM videos WHERE id = @id",
        r => (OwnerId: r.GetInt64(0), FileName: r.GetString(1)),
        ("@id", id));

    if (rows.Count == 0)
        return Results.NotFound(new { error = "Video bulunamadı." });
    if (rows[0].OwnerId != me)
        return Results.Json(new { error = "Bu video sana ait değil." }, statusCode: 403);

    db.Exec("DELETE FROM comments WHERE video_id = @id", ("@id", id));
    db.Exec("DELETE FROM video_likes WHERE video_id = @id", ("@id", id));
    db.Exec("DELETE FROM videos WHERE id = @id", ("@id", id));
    try { File.Delete(Path.Combine(uploadsDir, rows[0].FileName)); } catch { /* dosya yoksa sorun değil */ }

    return Results.Ok(new { ok = true });
}).RequireAuthorization();

// ---------------------------- Beğeni ----------------------------

api.MapPost("/videos/{id:long}/like", (long id, ClaimsPrincipal user) =>
{
    var me = Util.UserId(user)!.Value;

    var exists = Convert.ToInt64(db.Scalar("SELECT COUNT(*) FROM videos WHERE id = @id", ("@id", id)));
    if (exists == 0)
        return Results.NotFound(new { error = "Video bulunamadı." });

    var had = Convert.ToInt64(db.Scalar(
        "SELECT COUNT(*) FROM video_likes WHERE user_id = @u AND video_id = @v", ("@u", me), ("@v", id))) > 0;

    if (had)
        db.Exec("DELETE FROM video_likes WHERE user_id = @u AND video_id = @v", ("@u", me), ("@v", id));
    else
        db.Exec("INSERT OR IGNORE INTO video_likes (user_id, video_id, created_at) VALUES (@u, @v, @c)",
            ("@u", me), ("@v", id), ("@c", Util.Now()));

    var likes = Convert.ToInt64(db.Scalar("SELECT COUNT(*) FROM video_likes WHERE video_id = @v", ("@v", id)));
    return Results.Ok(new { liked = !had, likes });
}).RequireAuthorization();

// ---------------------------- Yorumlar ----------------------------

api.MapGet("/videos/{id:long}/comments", (long id) =>
{
    var list = db.Query(
        @"SELECT c.id, c.text, u.username, c.created_at
          FROM comments c JOIN users u ON u.id = c.user_id
          WHERE c.video_id = @v ORDER BY c.id DESC LIMIT 100",
        r => new CommentDto(r.GetInt64(0), r.GetString(1), r.GetString(2), r.GetString(3)),
        ("@v", id));
    return Results.Ok(list);
});

api.MapPost("/videos/{id:long}/comments", (long id, CommentReq body, ClaimsPrincipal user) =>
{
    var me = Util.UserId(user)!.Value;
    var text = (body.Text ?? "").Trim();

    if (text.Length == 0 || text.Length > 300)
        return Results.BadRequest(new { error = "Yorum 1-300 karakter olmalı." });

    var exists = Convert.ToInt64(db.Scalar("SELECT COUNT(*) FROM videos WHERE id = @id", ("@id", id)));
    if (exists == 0)
        return Results.NotFound(new { error = "Video bulunamadı." });

    var now = Util.Now();
    var commentId = Convert.ToInt64(db.Scalar(
        "INSERT INTO comments (video_id, user_id, text, created_at) VALUES (@v, @u, @t, @c) RETURNING id",
        ("@v", id), ("@u", me), ("@t", text), ("@c", now)));
    var count = Convert.ToInt64(db.Scalar("SELECT COUNT(*) FROM comments WHERE video_id = @v", ("@v", id)));

    return Results.Ok(new
    {
        id = commentId,
        text,
        username = user.Identity?.Name,
        createdAt = now,
        count
    });
}).RequireAuthorization();

Console.WriteLine("Promptly hazır. Tarayıcıda aç: http://localhost:5080");
app.Run();

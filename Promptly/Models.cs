using System.Globalization;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.Data.Sqlite;

namespace Promptly;

// ---- İstemciden gelen istekler ----
public record AuthReq(string? Username, string? Password);
public record CommentReq(string? Text);

// ---- İstemciye giden cevaplar (JSON'a camelCase olarak çevrilir) ----
public record VideoDto(
    long Id,
    string Title,
    string Description,
    string Tool,
    string Url,
    string CreatedAt,
    long UserId,
    string Username,
    long Likes,
    long Comments,
    bool Liked);

public record CommentDto(long Id, string Text, string Username, string CreatedAt);

public record ProfileDto(long Id, string Username, string CreatedAt, long VideoCount, long TotalLikes);

public static class Util
{
    /// <summary>Video listesi için ortak SELECT. @me = bakan kullanıcının id'si (girişsiz: 0).</summary>
    public const string VideoSelect = @"
SELECT v.id, v.title, v.description, v.tool, v.file_name, v.created_at, v.user_id, u.username,
       (SELECT COUNT(*) FROM video_likes l WHERE l.video_id = v.id) AS like_count,
       (SELECT COUNT(*) FROM comments c WHERE c.video_id = v.id)    AS comment_count,
       EXISTS (SELECT 1 FROM video_likes l2 WHERE l2.video_id = v.id AND l2.user_id = @me) AS liked
FROM videos v
JOIN users u ON u.id = v.user_id
";

    public static VideoDto MapVideo(SqliteDataReader r) => new VideoDto(
        r.GetInt64(0),
        r.GetString(1),
        r.GetString(2),
        r.GetString(3),
        "/uploads/" + r.GetString(4),
        r.GetString(5),
        r.GetInt64(6),
        r.GetString(7),
        r.GetInt64(8),
        r.GetInt64(9),
        r.GetInt64(10) == 1);

    public static string Now() =>
        DateTime.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture);

    public static bool UsernameOk(string s) => Regex.IsMatch(s, "^[A-Za-z0-9_]{3,20}$");

    /// <summary>Giriş yapmış kullanıcının id'si; giriş yoksa null.</summary>
    public static long? UserId(ClaimsPrincipal user)
    {
        var value = user.FindFirst(ClaimTypes.NameIdentifier)?.Value;
        if (long.TryParse(value, out var id))
        {
            return id;
        }
        return null;
    }

    public static string HashPassword(string password)
    {
        var salt = RandomNumberGenerator.GetBytes(16);
        var hash = Rfc2898DeriveBytes.Pbkdf2(password, salt, 100_000, HashAlgorithmName.SHA256, 32);
        return Convert.ToBase64String(salt) + ":" + Convert.ToBase64String(hash);
    }

    public static bool VerifyPassword(string password, string stored)
    {
        var parts = stored.Split(':');
        if (parts.Length != 2)
        {
            return false;
        }
        var salt = Convert.FromBase64String(parts[0]);
        var expected = Convert.FromBase64String(parts[1]);
        var actual = Rfc2898DeriveBytes.Pbkdf2(password, salt, 100_000, HashAlgorithmName.SHA256, expected.Length);
        return CryptographicOperations.FixedTimeEquals(actual, expected);
    }

    /// <summary>Kullanıcıyı çerez ile giriş yaptırır.</summary>
    public static async Task SignIn(HttpContext ctx, long id, string username)
    {
        var claims = new List<Claim>
        {
            new Claim(ClaimTypes.NameIdentifier, id.ToString()),
            new Claim(ClaimTypes.Name, username)
        };
        var identity = new ClaimsIdentity(claims, CookieAuthenticationDefaults.AuthenticationScheme);
        await ctx.SignInAsync(
            CookieAuthenticationDefaults.AuthenticationScheme,
            new ClaimsPrincipal(identity),
            new AuthenticationProperties { IsPersistent = true });
    }
}

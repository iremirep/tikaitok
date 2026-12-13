# Promptly

Yapay zeka ile üretilmiş videoların paylaşıldığı, dikey kaydırmalı video akışı platformu (ilk sürüm).
ASP.NET Core 8 (C#) + SQLite + sade HTML/CSS/JavaScript.

## Yapabildikleri
- Kayıt ol, giriş yap, çıkış yap
- Video yükle (mp4, webm, mov; en fazla 250 MB). Başlık, açıklama ve üretim aracı (Sora, Veo, Runway...) girilir
- Dikey akışta kaydırarak izle: görünen video otomatik oynar, tek dokunuş durdurur, çift dokunuş beğenir
- Beğeni, yorum, bağlantı kopyalama
- "Yeni" ve "Popüler" sıralaması
- Profil sayfası, kendi videolarını silme

## Çalıştırma

### 1. .NET 8 SDK'yı kur (bir kez)
https://dotnet.microsoft.com/download/dotnet/8.0 adresinden **SDK 8.0.x** indirip kur.
Kurulumdan sonra terminalde `dotnet --version` yaz, `8.` ile başlayan bir sürüm görmelisin.

### 2a. Visual Studio 2022 ile
1. VS 2022'nin güncel olması gerekir (17.8 veya üstü). Kurulumda "ASP.NET and web development" iş yükü seçili olmalı.
2. **File > Open > Project/Solution** diyip `Promptly.csproj` dosyasını seç.
3. Üstteki yeşil **Promptly** düğmesine bas (ya da F5). Tarayıcı kendiliğinden açılır.

### 2b. VS Code ile
1. **File > Open Folder** ile bu klasörü aç.
2. Terminali aç (Ctrl + `) ve şunu yaz:
   ```
   dotnet run
   ```
3. Tarayıcıda şu adresi aç: http://localhost:5080

İlk çalıştırmada NuGet paketleri indirilir, internet gerekir.

## Dosyalar
| Dosya | Ne işe yarar |
|---|---|
| `Program.cs` | Tüm API uç noktaları: giriş, video, beğeni, yorum |
| `Db.cs` | SQLite veritabanı ve tabloların oluşturulması |
| `Models.cs` | Veri sınıfları, şifre hashleme, ortak SQL |
| `wwwroot/index.html` | Sayfanın iskeleti |
| `wwwroot/css/app.css` | Tüm görünüm: renkler, yerleşim |
| `wwwroot/js/app.js` | Arayüzün tüm davranışı: akış, yükleme, profil |
| `wwwroot/uploads/` | Yüklenen videolar buraya kaydedilir |
| `data/promptly.db` | Veritabanı dosyası (ilk çalıştırmada oluşur) |

## Sık karşılaşılan sorunlar
- **Sayfa açılmıyor / port dolu:** `Properties/launchSettings.json` içindeki `5080` değerini başka bir sayıyla değiştir (ör. 5090).
- **Videolar sessiz başlıyor:** Tarayıcılar sesli otomatik oynatmaya izin vermez. Sağ üstteki hoparlör düğmesine (ya da M tuşuna) bas.
- **Yüklediğim .mov oynamıyor:** Tarayıcı bazı .mov dosyalarını çözemez. mp4 (H.264) ya da webm yükle.
- **Her şeyi sıfırlamak:** Uygulamayı durdur, `data` klasörünü ve `wwwroot/uploads` içindeki videoları sil.

## Sonraki adımlar
Yapay zeka aracı filtresi, arama, takip etme, video küçük resimleri, yönetici paneli, internette yayınlama (hosting).

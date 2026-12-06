# 國立高雄科技大學（第一校區）BlenderGIS 立體校園導覽系統

結合 **BlenderGIS (`BlenderGIS-master`)** 空間投影核心、**OpenStreetMap 開放街圖實測建築與道路資料**、**Copernicus/SRTM DEM 數值高程模型**，並完整融合官方**「第一校區校區平面圖」**與**「第一校區散步地圖」**所建置之 3D 互動立體校園導覽系統。

---

## 🌟 系統特色

1. **真實 GIS 空間資料與 BlenderGIS 管線**
   - 直接呼叫 `BlenderGIS-master/core/proj/utm.py`（UTM Zone 51N, EPSG:32651）將 WGS84 經緯度轉換為公尺級局部座標。
   - 透過 OpenStreetMap API 擷取第一校區真實建築輪廓（24 棟校內建物 + 7 棟周邊建物）、146 條道路（含國道一號中山高速公路與大學橋）、生態池（鴴池）、運動球場、7 處停車場、YouBike 2.0 站點與公車站。
   - 串接 Open-Meteo Copernicus/SRTM DEM 取得校區真實海拔高程網格（11.0m–28.0m），支援即時調整地形垂直誇張倍數（0x–3x）。
   - 隨附 `blender/build_nkust_campus_blender.py`，可於安裝 Blender 後一鍵重建 `.blend` 與 `.glb` 3D 場景檔。

2. **完整融合兩張官方校園平面圖**
   - **東校區（教學研究區・燕巢區大學路1號）**：行政大樓（A棟）、電資學院（B棟）、管理學院（C棟）、外語學院（D棟）、財金學院（E棟）、工學院（F棟）、圖書資訊大樓（J棟，特別標註 **B1 創夢工場 First Innovation Lab** 與第六停車場步行建議路線）、學生活動中心（K棟）、高科大館／創業園區招待所（L棟）、教師研究大樓（R棟）、實作工場群、職務宿舍、智慧防災實作工場。
   - **西校區（運動休憩區・楠梓區卓越路2號）**：敬業樓、樂群樓、游泳館、產業創新園區、標準 400m 田徑運動場、壘球場、籃球場、排球場、溜冰場、烤肉區與生態池（鴴池）。
   - **第一校區散步地圖 14 處特色景點與公共藝術**：① 木棧道、② 落陽坡、③ 鴴池、④ 漾、⑤ 迎曦亭、⑥ 時光噴泉、⑦ 360度、⑧ 翱翔科技天空、⑨ 校史室／第e書房／創夢工場、⑩ 垂榕道、⑪ 資訊樂園、⑫ 條碼叢林、⑬ 知識拼圖、⑭ 初芽。

3. **多元導覽與智慧路線規劃**
   - **四種瀏覽模式**：空拍鳥瞰、第一人稱貼地漫步（1.8m 視線高度）、愛心鐵馬騎行（2.5x 速）、14 景點自動散步導覽。
   - **Dijkstra 最短路徑導航**：涵蓋 36 個校園節點與 51 條路徑（含跨國道一號之大學橋），即時繪製 3D 發光路線並計算距離、步行與愛心鐵馬時間。
   - **天候與日照**：日間、落陽坡夕陽、夜間燈景（含建築燈窗、大學橋燈光與國道一號車流）。

---

## 🚀 啟動方式

### 1. 直接開啟 3D 互動網頁導覽
雙擊執行：
```
start_server.bat
```
或於終端機執行：
```powershell
cd C:\download\nkust-first-campus-3d-tour
python -m http.server 8090
```
接著以瀏覽器開啟 `http://localhost:8090/index.html`（亦支援直接雙擊 `index.html` 離線開啟）。

### 2. 重新擷取最新 OpenStreetMap / DEM 開放資料
```powershell
python gis_pipeline/fetch_nkust_gis.py
python gis_pipeline/build_campus_catalog.py
```

### 3. 於 Blender 中重建 `.blend` 與 `.glb` 3D 模型
安裝 Blender 後執行：
```powershell
blender --background --python blender/build_nkust_campus_blender.py
```

"""
NKUST First Campus — GIS Data Fusion & Catalog Builder
Fuses:
  1. Real OpenStreetMap (OSM) building footprints, roads, National Highway No. 1,
     University Bridge, 鴴池 (ecological pond), sports courts, parking lots, YouBike 2.0 & Bus stops
  2. Real Copernicus/SRTM DEM elevation grid (11m - 28m)
  3. Official NKUST First Campus Map (校區平面圖) — East & West Campuses + B1 創夢工場
  4. Official NKUST First Campus Walking Map (第一校區散步地圖) — 14 landmarks & public art

Outputs:
  - data/nkust_campus_bundle.json
  - data/nkust_campus_bundle.js  (window.NKUST_CAMPUS_DATA for instant zero-CORS loading)
"""

import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
GIS_PATH = DATA_DIR / "nkust_gis_data.json"

# Campus active clip bounds in local meters (centered on University Bridge area)
CLIP_X = (-680.0, 1020.0)
CLIP_Z = (-460.0, 560.0)

# Curated architectural & functional metadata matched by OSM building name
BUILDING_META = {
    "行政大樓": {
        "code": "A棟",
        "en": "Administration Building",
        "zone": "east",
        "zone_label": "東校區・教學研究區",
        "category": "admin",
        "floors": "地上 6 層 / 地下 1 層",
        "height": 24.0,
        "color": "#d97777",
        "roof_color": "#7f3939",
        "desc": "校級行政中樞，包含校長室、教務處、學務處、總務處、研發處與國際事務處，建築前方連接資訊樂園公共藝術廣場。",
    },
    "電機資訊學院": {
        "code": "B棟",
        "en": "College of Electrical Engineering & Computer Science",
        "zone": "east",
        "zone_label": "東校區・教學研究區",
        "category": "academic",
        "floors": "地上 5 層 / 地下 1 層",
        "height": 21.0,
        "color": "#d69b7a",
        "roof_color": "#8c563c",
        "fixed_wall_color": True,
        "brick_wall": True,
        "desc": "電資學院核心館舍，涵蓋電腦與通訊工程、電子工程、智慧自動化等系所實驗室與大型階梯教室，北鄰公共藝術「初芽」。",
    },
    "管理學院": {
        "code": "C棟",
        "en": "College of Management",
        "zone": "east",
        "zone_label": "東校區・教學研究區",
        "category": "academic",
        "floors": "地上 5 層 / 地下 1 層",
        "height": 21.0,
        "color": "#e08aa8",
        "roof_color": "#8c435d",
        "desc": "管理學院教學大樓，包含行銷與流通、運籌管理、資訊管理、企業管理等系所，北側草坪設有公共藝術「知識拼圖」，南鄰小森林步道。",
    },
    "外語學院": {
        "code": "D棟",
        "en": "College of Foreign Languages",
        "zone": "east",
        "zone_label": "東校區・教學研究區",
        "category": "academic",
        "floors": "地上 5 層 / 地下 1 層",
        "height": 20.5,
        "color": "#df7ca0",
        "roof_color": "#873c57",
        "desc": "外語學院包含應用英語、應用日語、應用德語系及外語教學中心，西側與財金學院間設有醒目紅色公共藝術「條碼叢林」。",
    },
    "財金學院": {
        "code": "E棟",
        "en": "College of Finance and Banking",
        "zone": "east",
        "zone_label": "東校區・教學研究區",
        "category": "academic",
        "floors": "地上 5 層 / 地下 1 層",
        "height": 20.5,
        "color": "#e2839b",
        "roof_color": "#8c4154",
        "desc": "財務金融學院大樓，包含金融、財務管理、風險管理與保險、會計資訊等系所，西鄰第六停車場與大學橋東入口。",
    },
    "工學院": {
        "code": "F棟",
        "en": "College of Engineering",
        "zone": "east",
        "zone_label": "東校區・教學研究區",
        "category": "academic",
        "floors": "地上 5 層 / 地下 1 層",
        "height": 21.5,
        "color": "#d69b7a",
        "roof_color": "#8c563c",
        "fixed_wall_color": True,
        "brick_wall": True,
        "desc": "工學院旗艦大樓，涵蓋營建工程、環境與安全衛生工程、機械與自動化工程等系所與專業實驗室，鄰近大學路大門與第一、第二停車場。",
    },
    "圖書資訊大樓": {
        "code": "J棟",
        "en": "Library & Information Building (B1 First Innovation Lab)",
        "zone": "east",
        "zone_label": "東校區・教學研究區",
        "category": "landmark",
        "floors": "地上 5 層 / 地下 1 層（B1 創夢工場）",
        "height": 23.5,
        "color": "#ec4899",
        "roof_color": "#831843",
        "desc": "第一校區地標建築！館內整合圖書館、電算中心、⑨校史室、第e書房，以及地下一樓全臺知名創客基地「創夢工場 (First Innovation Lab)」。訪客可將車輛停放於第六停車場步行即達！",
    },
    "學生活動中心": {
        "code": "K棟",
        "en": "Student Activity Center",
        "zone": "east",
        "zone_label": "東校區・教學研究區",
        "category": "activity",
        "floors": "地上 3 層",
        "height": 15.5,
        "color": "#e879a9",
        "roof_color": "#863759",
        "desc": "學生社團、展演與生活中心，內設學生餐廳、7-11 便利商店與校園書局；北側廣場為⑥時光噴泉、⑦公共藝術「360度」，東側為⑧「翱翔科技天空」。",
    },
    "教學研究大樓": {
        "code": "R棟",
        "en": "Faculty Research Building (教師研究大樓)",
        "zone": "east",
        "zone_label": "東校區・教學研究區",
        "category": "academic",
        "floors": "地上 6 層",
        "height": 23.0,
        "color": "#d69b7a",
        "roof_color": "#8c563c",
        "fixed_wall_color": True,
        "brick_wall": True,
        "desc": "教師研究大樓（OSM 標註教學研究大樓），提供各學院專任教師研究室、產學研發中心與研討空間。",
    },
    "創業園區、招待所": {
        "code": "L棟",
        "en": "NKUST Hall / Entrepreneurship Park & Guest House (高科大館)",
        "zone": "east",
        "zone_label": "東校區・教學研究區",
        "category": "facility",
        "floors": "地上 4 層",
        "height": 16.5,
        "color": "#c9a679",
        "roof_color": "#785c3a",
        "desc": "高科大館（原創業園區暨招待所），提供創新育成團隊進駐、國際學者與貴賓住宿接待服務，南鄰⑩垂榕道。",
    },
    "實作工廠": {
        "code": "W1",
        "en": "Engineering Workshop (實作工場)",
        "zone": "east",
        "zone_label": "東校區・教學研究區",
        "category": "workshop",
        "floors": "地上 2 層挑高",
        "height": 11.5,
        "color": "#1d7a8a",
        "roof_color": "#0f4c5c",
        "desc": "機械加工、營建材料與工程實務操作工場。",
    },
    "跨領域實作工廠": {
        "code": "W2",
        "en": "Cross-Disciplinary Workshop (跨領域實作工場)",
        "zone": "east",
        "zone_label": "東校區・教學研究區",
        "category": "workshop",
        "floors": "地上 2 層挑高",
        "height": 11.5,
        "color": "#2589bd",
        "roof_color": "#165373",
        "desc": "跨領域專題實作與機電整合教學場域。",
    },
    "智慧製造實作工廠": {
        "code": "W3",
        "en": "Smart Manufacturing Workshop (智慧製造實作工場)",
        "zone": "east",
        "zone_label": "東校區・教學研究區",
        "category": "workshop",
        "floors": "地上 2 層挑高",
        "height": 11.5,
        "color": "#0ea5e9",
        "roof_color": "#075985",
        "desc": "工業 4.0 智慧製造、CNC 自動化與機器人實習示範場域。",
    },
    "職務宿舍": {
        "code": "S棟",
        "en": "Faculty & Staff Dormitory",
        "zone": "east",
        "zone_label": "東校區・教學研究區",
        "category": "dorm",
        "floors": "地上 5 層",
        "height": 18.0,
        "color": "#b59e7d",
        "roof_color": "#6e5d45",
        "desc": "東校區東北隅之教職員職務宿舍區，環境清幽綠意盎然。",
    },
    "敬業樓(學生宿舍)": {
        "code": "敬業樓",
        "en": "Jing-Ye Student Dormitory",
        "zone": "west",
        "zone_label": "西校區・運動休憩區",
        "category": "dorm",
        "floors": "地上 6 層",
        "height": 22.0,
        "color": "#c89b6e",
        "roof_color": "#7a5735",
        "desc": "西校區大型學生宿舍（南北棟），鄰近大學橋西端、機車停車場、籃球場與游泳館，生活機能便利。",
    },
    "樂群樓(學生宿舍)": {
        "code": "樂群樓",
        "en": "Le-Qun Student Dormitory",
        "zone": "west",
        "zone_label": "西校區・運動休憩區",
        "category": "dorm",
        "floors": "地上 6 層",
        "height": 22.0,
        "color": "#c99668",
        "roof_color": "#7a5330",
        "desc": "西校區學生宿舍與宿舍餐廳所在地，緊鄰卓越路大門、田徑運動場與產業創新園區。",
    },
    "游泳館": {
        "code": "SW",
        "en": "Indoor Swimming Pool",
        "zone": "west",
        "zone_label": "西校區・運動休憩區",
        "category": "sports",
        "floors": "地上 2 層挑高",
        "height": 12.0,
        "color": "#38bdf8",
        "roof_color": "#0369a1",
        "desc": "標準室內溫水游泳館，北側設有 YouBike 2.0 租賃站，南側緊鄰生態池（鴴池）與排籃球場。",
    },
    "產業創新園區": {
        "code": "I棟",
        "en": "Industry Innovation Park",
        "zone": "west",
        "zone_label": "西校區・運動休憩區",
        "category": "academic",
        "floors": "地上 4 層",
        "height": 17.5,
        "color": "#e27d99",
        "roof_color": "#8a3e54",
        "desc": "西校區西南側之產學研發與創新育成基地，結合企業研發中心與專屬停車場。",
    },
}

# Supplementary campus buildings from Official Map 1 & Map 2 not present as OSM ways
EXTRA_CAMPUS_BUILDINGS = [
    {
        "osm_id": -101,
        "name": "智慧防災實作工場",
        "code": "D-Lab",
        "en": "Smart Disaster Prevention Workshop",
        "zone": "east",
        "zone_label": "東校區・教學研究區",
        "category": "workshop",
        "floors": "地上 3 層",
        "height": 13.5,
        "color": "#2563eb",
        "roof_color": "#1e3a8a",
        "centroid": [340.0, 232.0],
        "lat": 22.7535,
        "lon": 120.3349,
        "polygon": [[320, 214], [360, 214], [360, 250], [320, 250], [320, 214]],
        "desc": "位於東校區南側第五停車場旁，結合南區毒化災應變訓練與智慧防災實作展示空間。",
    },
    {
        "osm_id": -102,
        "name": "南區毒化災中心暨環境教育展示中心",
        "code": "Env-C",
        "en": "Southern Toxic Disaster & Environmental Education Center",
        "zone": "east",
        "zone_label": "東校區・教學研究區",
        "category": "workshop",
        "floors": "地上 3 層",
        "height": 13.0,
        "color": "#0d9488",
        "roof_color": "#115e59",
        "centroid": [430.0, 238.0],
        "lat": 22.7534,
        "lon": 120.3358,
        "polygon": [[404, 222], [456, 222], [456, 254], [404, 254], [404, 222]],
        "desc": "依據第一校區散步地圖標示之「南區毒化災中心」與「高雄市環境教育資訊展示中心」。",
    },
    {
        "osm_id": -103,
        "name": "污水處理廠",
        "code": "WWTP",
        "en": "Wastewater Treatment Plant",
        "zone": "east",
        "zone_label": "東校區・教學研究區",
        "category": "facility",
        "floors": "地上 1 層設施",
        "height": 6.5,
        "color": "#64748b",
        "roof_color": "#334155",
        "centroid": [275.0, 224.0],
        "lat": 22.7536,
        "lon": 120.3343,
        "polygon": [[258, 212], [292, 212], [292, 236], [258, 236], [258, 212]],
        "desc": "校園生態水資源循環與污水淨化處理設施。",
    },
]

# 14 Official Walking Map Landmarks & Public Arts (第一校區散步地圖)
WALKING_LANDMARKS = [
    {
        "num": 1,
        "id": "walk_01",
        "name": "① 木棧道",
        "en": "Ecological Wooden Boardwalk",
        "zone": "west",
        "type": "scenic",
        "x": -22.0,
        "z": 236.0,
        "desc": "橫越西校區生態池（鴴池）水面的景觀木棧道，可近距離觀賞高蹺鴴、紅冠水雞與濕地生態，是第一校區最具代表性的散步路線。",
    },
    {
        "num": 2,
        "id": "walk_02",
        "name": "② 落陽坡",
        "en": "Sunset Grass Slope",
        "zone": "west",
        "type": "scenic",
        "x": 18.0,
        "z": 318.0,
        "desc": "位於生態池南側的開闊綠草緩坡，傍晚時分夕陽倒映於鴴池水面，景色迷人，為學生休憩與野餐勝地。",
    },
    {
        "num": 3,
        "id": "walk_03",
        "name": "③ 鴴池（生態池）",
        "en": "Heng Pond (Ecological Wetland)",
        "zone": "west",
        "type": "scenic",
        "x": -7.15,
        "z": 239.02,
        "desc": "第一校區滯洪與生態濕地核心，以棲息於此的保育類候鳥「高蹺鴴」命名，兼具防洪調蓄與自然生態教育功能。",
    },
    {
        "num": 4,
        "id": "walk_04",
        "name": "④ 公共藝術－漾",
        "en": "Public Art: Ripple (Yang)",
        "zone": "west",
        "type": "art",
        "art_style": "ripple_stone",
        "x": -48.0,
        "z": 184.0,
        "desc": "矗立於生態池北岸與游泳館間的石雕公共藝術，以水波漣漪意象呼應鴴池的生態律動。",
    },
    {
        "num": 5,
        "id": "walk_05",
        "name": "⑤ 迎曦亭",
        "en": "Ying-Xi Pavilion",
        "zone": "east",
        "type": "scenic",
        "x": 284.0,
        "z": 66.0,
        "desc": "座落於大學橋東端出口旁的木構遮陽涼亭，為往返東西校區師生遮陽歇腳與觀賞晨曦的必經節點。",
    },
    {
        "num": 6,
        "id": "walk_06",
        "name": "⑥ 時光噴泉",
        "en": "Time Fountain",
        "zone": "east",
        "type": "scenic",
        "x": 356.0,
        "z": 58.0,
        "desc": "位於圖書資訊大樓南側與學生活動中心前廣場的夜間燈光噴泉，夜晚水柱伴隨光影律動，氣氛浪漫。",
    },
    {
        "num": 7,
        "id": "walk_07",
        "name": "⑦ 公共藝術－360度",
        "en": "Public Art: 360 Degrees",
        "zone": "east",
        "type": "art",
        "art_style": "red_360",
        "x": 398.0,
        "z": 46.0,
        "desc": "學生活動中心前醒目的紅色幾何動感雕塑，象徵科技大學全方位跨領域思維與無限創意視角。",
    },
    {
        "num": 8,
        "id": "walk_08",
        "name": "⑧ 公共藝術－翱翔科技天空",
        "en": "Public Art: Soaring Tech Sky",
        "zone": "east",
        "type": "art",
        "art_style": "tech_monolith",
        "x": 456.0,
        "z": 56.0,
        "desc": "位於學生活動中心東側草坪之銀藍直立幾何柱體雕塑，展現高科大邁向未來科技天際的精神。",
    },
    {
        "num": 9,
        "id": "walk_09",
        "name": "⑨ 校史室・第e書房・創夢工場",
        "en": "History Room, e-Study & First Innovation Lab",
        "zone": "east",
        "type": "highlight",
        "x": 354.19,
        "z": -17.59,
        "desc": "位於圖書資訊大樓（J棟）內的三大必訪特色空間：典藏校史記憶的校史室、現代化閱讀空間第e書房，以及 B1 全國標竿創客空間「創夢工場」。",
    },
    {
        "num": 10,
        "id": "walk_10",
        "name": "⑩ 垂榕道",
        "en": "Weeping Fig Tree Trail",
        "zone": "east",
        "type": "scenic",
        "x": 545.0,
        "z": 45.0,
        "desc": "蜿蜒於東校區南側、高科大館與學生活動中心之間的綠蔭人行步道，兩側垂榕成蔭，涼爽宜人。",
    },
    {
        "num": 11,
        "id": "walk_11",
        "name": "⑪ 公共藝術－資訊樂園",
        "en": "Public Art: Info Paradise",
        "zone": "east",
        "type": "art",
        "art_style": "info_stone",
        "x": 585.0,
        "z": -108.0,
        "desc": "位於行政大樓西側資訊廊道的互動石雕公共藝術，融入鍵盤與資訊符號肌理，兼具景觀與休憩座椅功能。",
    },
    {
        "num": 12,
        "id": "walk_12",
        "name": "⑫ 公共藝術－條碼叢林",
        "en": "Public Art: Barcode Jungle",
        "zone": "east",
        "type": "art",
        "art_style": "barcode_jungle",
        "x": 405.0,
        "z": -118.0,
        "desc": "座落於財金學院與外語學院之間的鮮紅柵欄狀條碼藝術裝置，光影穿透其間極具攝影張力，是校園超人氣打卡點。",
    },
    {
        "num": 13,
        "id": "walk_13",
        "name": "⑬ 公共藝術－知識拼圖",
        "en": "Public Art: Knowledge Puzzle",
        "zone": "east",
        "type": "art",
        "art_style": "knowledge_puzzle",
        "x": 512.0,
        "z": -238.0,
        "desc": "位於外語學院與管理學院北側草坪的巨型黑色石材拼圖雕塑，象徵不同領域知識的串聯與激盪。",
    },
    {
        "num": 14,
        "id": "walk_14",
        "name": "⑭ 公共藝術－初芽",
        "en": "Public Art: First Sprout",
        "zone": "east",
        "type": "art",
        "art_style": "first_sprout",
        "x": 668.0,
        "z": -256.0,
        "desc": "座落於工學院與電資學院中庭的青銅芽狀雕塑，寓意青年學子在第一校區扎根萌芽、茁壯成長。",
    },
]

# Key Campus Gates & Special Spots
CAMPUS_GATES = [
    {
        "id": "gate_east",
        "name": "大學路大門（東校區）",
        "en": "University Rd. Main Gate (East Campus)",
        "zone": "east",
        "x": 470.0,
        "z": -315.0,
        "desc": "地址：高雄市燕巢區大學路1號。東校區主要迎賓圓環入口，鄰近第一停車場與機車停車場。",
    },
    {
        "id": "gate_west",
        "name": "卓越路大門（西校區）",
        "en": "Zhuoyue Rd. Main Gate (West Campus)",
        "zone": "west",
        "x": -35.0,
        "z": 412.0,
        "desc": "地址：高雄市楠梓區卓越路2號。西校區主要入口，鄰近樂群樓、生態池、烤肉區與公車站。",
    },
    {
        "id": "bridge_univ",
        "name": "大學橋（跨國道一號連通橋）",
        "en": "University Bridge (Over National Highway No. 1)",
        "zone": "bridge",
        "x": 206.0,
        "z": 95.0,
        "desc": "橫跨中山高速公路（國道一號）的校園地標連通橋，串聯西校區（運動休憩區）與東校區（教學研究區），設有人車分道與愛心鐵馬專用道。",
    },
    {
        "id": "bbq_area",
        "name": "校園烤肉區",
        "en": "Campus BBQ Area",
        "zone": "west",
        "x": 85.0,
        "z": 365.0,
        "desc": "位於西校區東南側、落陽坡南方的戶外烤肉休憩區，適合班級與社團聯誼活動。",
    },
]

# Pedestrian & Bike Routing Network (Nodes & Edges connecting East <-> Bridge <-> West)
ROUTING_NODES = {
    "gate_east": {"name": "大學路大門（東校區）", "x": 470, "z": -315},
    "p1": {"name": "第一停車場", "x": 555, "z": -339},
    "p2": {"name": "第二停車場", "x": 781, "z": -352},
    "p3": {"name": "第三停車場", "x": 775, "z": -182},
    "p4": {"name": "第四停車場", "x": 249, "z": -250},
    "p5": {"name": "第五停車場", "x": 412, "z": 198},
    "p6": {"name": "第六停車場（創夢工場建議停車）", "x": 253, "z": -55},
    "library": {"name": "圖書資訊大樓（B1 創夢工場）", "x": 354, "z": -18},
    "finance": {"name": "財金學院（E棟）", "x": 344, "z": -92},
    "barcode": {"name": "⑫ 條碼叢林", "x": 405, "z": -118},
    "flang": {"name": "外語學院（D棟）", "x": 467, "z": -148},
    "puzzle": {"name": "⑬ 知識拼圖", "x": 512, "z": -238},
    "mgmt": {"name": "管理學院（C棟）", "x": 572, "z": -193},
    "eecs": {"name": "電機資訊學院（B棟）", "x": 679, "z": -213},
    "eng": {"name": "工學院（F棟）", "x": 654, "z": -295},
    "sprout": {"name": "⑭ 初芽", "x": 668, "z": -256},
    "admin": {"name": "行政大樓（A棟）", "x": 655, "z": -134},
    "faculty": {"name": "教師研究大樓（R棟）", "x": 753, "z": -245},
    "nkust_hall": {"name": "高科大館（創業園區／招待所）", "x": 631, "z": -45},
    "activity": {"name": "學生活動中心（K棟）", "x": 414, "z": 99},
    "fountain": {"name": "⑥ 時光噴泉 / ⑦ 360度", "x": 368, "z": 52},
    "fig_trail": {"name": "⑩ 垂榕道", "x": 545, "z": 45},
    "workshops": {"name": "實作工場群（智慧製造／跨領域）", "x": 865, "z": -160},
    "disaster_lab": {"name": "智慧防災實作工場", "x": 340, "z": 232},
    "pavilion": {"name": "⑤ 迎曦亭（大學橋東口）", "x": 284, "z": 66},
    "bridge_mid": {"name": "大學橋中段（跨越中山高）", "x": 206, "z": 95},
    "bridge_west": {"name": "大學橋西口", "x": 135, "z": 112},
    "jingye": {"name": "敬業樓（學生宿舍）", "x": 35, "z": 10},
    "swim": {"name": "游泳館（YouBike 2.0 站）", "x": -37, "z": 128},
    "pond": {"name": "③ 鴴池 / ① 木棧道", "x": -18, "z": 238},
    "sunset": {"name": "② 落陽坡", "x": 18, "z": 318},
    "gate_west": {"name": "卓越路大門（西校區）", "x": -35, "z": 412},
    "lequn": {"name": "樂群樓（學生宿舍）", "x": -215, "z": 365},
    "innovation": {"name": "產業創新園區", "x": -346, "z": 364},
    "track": {"name": "田徑運動場", "x": -295, "z": 200},
    "softball": {"name": "壘球場 / 籃球場 / 溜冰場", "x": -456, "z": 180},
}

ROUTING_EDGES = [
    ("gate_east", "p1"), ("gate_east", "puzzle"), ("gate_east", "p4"),
    ("p1", "eng"), ("p1", "p2"), ("p2", "eng"), ("p2", "faculty"),
    ("eng", "sprout"), ("sprout", "eecs"), ("eecs", "faculty"), ("eecs", "mgmt"),
    ("eecs", "admin"), ("faculty", "p3"), ("p3", "workshops"), ("p3", "admin"),
    ("puzzle", "flang"), ("puzzle", "mgmt"), ("flang", "mgmt"), ("flang", "barcode"),
    ("barcode", "finance"), ("finance", "p4"), ("finance", "p6"), ("finance", "library"),
    ("p6", "library"), ("p6", "pavilion"), ("library", "fountain"), ("library", "barcode"),
    ("fountain", "pavilion"), ("fountain", "activity"), ("activity", "fig_trail"),
    ("activity", "p5"), ("p5", "disaster_lab"), ("fig_trail", "nkust_hall"),
    ("nkust_hall", "admin"), ("admin", "mgmt"), ("admin", "flang"),
    ("pavilion", "bridge_mid"), ("bridge_mid", "bridge_west"),
    ("bridge_west", "jingye"), ("bridge_west", "swim"), ("bridge_west", "pond"),
    ("jingye", "swim"), ("swim", "pond"), ("swim", "track"),
    ("pond", "sunset"), ("sunset", "gate_west"), ("gate_west", "lequn"),
    ("lequn", "innovation"), ("lequn", "track"), ("track", "softball"),
    ("innovation", "softball"),
]


def in_bounds(x: float, z: float) -> bool:
    return CLIP_X[0] <= x <= CLIP_X[1] and CLIP_Z[0] <= z <= CLIP_Z[1]


def clip_polyline(pts):
    return [p for p in pts if in_bounds(p[0], p[1])]


def main():
    gis = json.loads(GIS_PATH.read_text(encoding="utf-8"))

    # 1. Enrich & filter buildings
    buildings = []
    for b in gis["buildings"]:
        cx, cz = b["centroid"]
        if not in_bounds(cx, cz):
            continue
        name = b.get("name", "").strip()
        meta = BUILDING_META.get(name)
        if meta:
            enriched = {
                **b,
                "code": meta["code"],
                "en": meta["en"],
                "zone": meta["zone"],
                "zone_label": meta["zone_label"],
                "category": meta["category"],
                "floors": meta["floors"],
                "height": meta["height"],
                "color": meta["color"],
                "roof_color": meta["roof_color"],
                "fixed_wall_color": meta.get("fixed_wall_color", False),
                "brick_wall": meta.get("brick_wall", False),
                "desc": meta["desc"],
                "is_campus": True,
            }
        else:
            # Surrounding community buildings (for urban GIS context)
            is_near = (-420 <= cx <= 960 and -390 <= cz <= 420)
            enriched = {
                **b,
                "name": name or f"周邊建物 ({b['osm_id']})",
                "code": "周邊",
                "en": "Surrounding Building",
                "zone": "context",
                "zone_label": "校區周邊生活圈（OSM）",
                "category": "context",
                "floors": f"{b['levels']} 層" if b.get("levels") else "約 3~6 層",
                "height": min(42.0, b.get("height", 14.0)),
                "color": "#64748b" if not is_near else "#94a3b8",
                "roof_color": "#334155",
                "desc": "透過 OpenStreetMap 開放資料匯入之校區周邊建築量體，提供真實地理空間脈絡。",
                "is_campus": False,
            }
        buildings.append(enriched)

    # Append curated extra campus buildings from official maps
    for eb in EXTRA_CAMPUS_BUILDINGS:
        buildings.append({**eb, "is_campus": True})

    # 2. Filter waters (keep 鴴池, drop off-campus river way)
    waters = [w for w in gis["waters"] if in_bounds(w["centroid"][0], w["centroid"][1])]

    # 3. Filter leisures & add standard 400m athletic track (運動場)
    leisures = [l for l in gis["leisures"] if in_bounds(l["centroid"][0], l["centroid"][1])]

    # 4. Filter parkings
    parkings = [p for p in gis["parkings"] if in_bounds(p["centroid"][0], p["centroid"][1])]

    # 5. Filter & classify roads
    roads = []
    for r in gis["roads"]:
        pts = clip_polyline(r["points"])
        if len(pts) >= 2:
            roads.append({**r, "points": pts})

    # 6. Filter POIs (YouBike 2.0, Bus Stops, etc.)
    pois = [p for p in gis["pois"] if in_bounds(p["x"], p["z"])]

    bundle = {
        "meta": gis["meta"],
        "dem": gis["dem"],
        "buildings": buildings,
        "waters": waters,
        "leisures": leisures,
        "parkings": parkings,
        "roads": roads,
        "pois": pois,
        "walking_landmarks": WALKING_LANDMARKS,
        "gates": CAMPUS_GATES,
        "routing": {
            "nodes": ROUTING_NODES,
            "edges": ROUTING_EDGES,
        },
        "presets": [
            {
                "id": "preset_maker",
                "label": "🚗 第六停車場 → 圖資大樓 B1 創夢工場（官方建議路線）",
                "from": "p6",
                "to": "library",
            },
            {
                "id": "preset_cross",
                "label": "🌉 大學路大門 → 大學橋 → ③ 鴴池木棧道",
                "from": "gate_east",
                "to": "pond",
            },
            {
                "id": "preset_dorm_eng",
                "label": "🚲 敬業樓宿舍 → 大學橋 → 工學院（上課通勤）",
                "from": "jingye",
                "to": "eng",
            },
            {
                "id": "preset_west_east",
                "label": "🚶 卓越路大門 → 落陽坡 → 學生活動中心",
                "from": "gate_west",
                "to": "activity",
            },
        ],
    }

    json_path = DATA_DIR / "nkust_campus_bundle.json"
    js_path = DATA_DIR / "nkust_campus_bundle.js"
    json_str = json.dumps(bundle, ensure_ascii=False)
    json_path.write_text(json_str, encoding="utf-8")
    js_path.write_text(f"window.NKUST_CAMPUS_DATA = {json_str};\n", encoding="utf-8")

    campus_cnt = sum(1 for b in buildings if b["is_campus"])
    print(
        f"[Bundle] Built {js_path.name} ({len(json_str) / 1024:.1f} KB)\n"
        f"  Campus Buildings : {campus_cnt} (+ {len(buildings) - campus_cnt} surrounding OSM context)\n"
        f"  Waters           : {len(waters)}\n"
        f"  Sports/Leisures  : {len(leisures)}\n"
        f"  Parkings         : {len(parkings)}\n"
        f"  Roads            : {len(roads)}\n"
        f"  Walking Landmarks: {len(WALKING_LANDMARKS)}\n"
        f"  Routing Nodes    : {len(ROUTING_NODES)} / Edges: {len(ROUTING_EDGES)}"
    )


if __name__ == "__main__":
    main()

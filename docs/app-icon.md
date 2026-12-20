# 墨舟 · macOS 应用图标（App Icon）重设计方案与评审说明

> 本轮交付：`design/app-icon/`（三案 SVG 母版 + 7 档 PNG + 对比板 / 小尺寸阶梯 / Dock 模拟 + 离线 QA）、`design/app-icon.html`（离线评审页）、`docs/app-icon.md`（本文）。
> 边界：**只新增** `design/app-icon/`、`design/app-icon.html` 与 `docs/app-icon.md`；未改动 `src/`、`scripts/`、`package.json`、`src-tauri/icons/`、`src-tauri/tauri.conf.json` 及上一轮遗留的未提交文件；未 commit / push / 切分支。**本轮不生成、不替换 `src-tauri/icons/` 下任何文件**，评审通过后再由工程师执行第 7 节规范。

---

## 1. 设计方向

墨舟是面向中文长篇小说作者的 macOS 本地优先写作器：界面是纯白纸页 + 墨黑文字 + 克制的钴蓝强调。应用图标不复制界面控件，而是把界面的「纸、墨、一点蓝」压缩成 16–1024px 都成立的品牌印记：

- **名字即图形**：墨舟 = 墨之舟、一叶扁舟航行墨海。「墨」给主形重量与书卷气，「舟」给可一眼认出的剪影，「纸页 / 稿纸 / 笔意」给写作工具属性。
- **纯白单主题**：纯白 squircle 底板，在白背景上靠极淡内描边 + 双层柔和投影立住；在深色背景上明亮干净。不做多彩渐变、不做大面积上色。
- **克制的钴蓝点睛**：钴蓝只出现在帆 / 墨点 / 稿纸描边与落款圆点，占底板面积 1.1%–5.6%（上限 22% 的约 1/4 以下）。大面积保持白与墨。
- **圆润、安静、有书卷气与一点机敏**：造型以圆角、连续弧线、干净剪影为主；避免卡通小船、Emoji 感、写实水墨飞白噪点、印章/毛笔字堆砌以及 16px 就糊掉的小字与细线。
- **单一母版**：三案共用同一套 1024 画布、824×824 squircle 底板、内描边、投影与色板语言，风格统一，差异只在构图与意象。

---

## 2. 三个可挑选方案

所有方案均由 `design/app-icon/build.cjs` 生成，SVG 内部按 `defs / shadow / board / glyph` 分组并带语义 id，可直接编辑或导出。

### 方案 A「一叶墨舟」（具象 · 书法弧线 · **推荐**）

- **概念**：一弯墨黑书法横捺作船身（像月牙弧，中段厚重、两端收锋，右侧船头上翘）；一片钴蓝折纸帆由两块同色系蓝面沿折痕拼成；一道墨黑桅杆从船身升起；底部两道极淡中性灰涟漪收住画面。
- **构图**（1024 画布，底板 100–924）：
  - 船身：`M 238 588 C 320 598 448 630 578 630 C 676 630 752 594 804 498 C 806 592 742 690 604 720 C 456 752 322 692 238 588 Z`，中段厚约 88–90px，右端船头抬升至 y≈498；占底板面积 8.1%。
  - 桅杆：x=553，y 232→610，圆形端帽，线宽 24px，底端被船身遮住。
  - 折纸帆：圆角三角 P(578,240) / R(770,512) / B(548,572)，圆角 r=26；折点 F 取 B→R 58% 处约 (676.8, 536.2)，左面亮钴蓝 `#0066CC`、右折面深钴蓝 `#0057B3`（裁剪在帆轮廓内，折痕利落）。钴蓝合计占底板 5.6%。
  - 涟漪：两条短弧（y≈786 与 y≈830，线宽 14 / 12px，`#D3D3D8`，第二条 75% 不透明），远看是纸面水纹，不抢主形。
- **为何是墨舟**：月牙船身是「舟」，厚重墨块是「墨」，折纸帆是纸页的折角；书法弧线的粗细变化带出笔意，是三案里「具象但不卡通」平衡最好的一案。
- **气质**：圆润、克制、机敏，像一笔写出的舟；与纯白界面的纸页、胶囊按钮同源。
- **风险**：船形最直白，若后续加细节（人物、波纹、文字）容易滑向插画，必须保持现在的三块色域和零细节。

### 方案 B「一墨藏舟」（极简 · 负空间 · 印记感）

- **概念**：中央一枚饱满墨滴（上尖下圆、顶部小圆角、底部略收平），墨滴内部用负空间镂出一叶白色小舟（弯月船身 + 细桅杆 + 右倾小三角帆）；右下角一枚钴蓝小墨点作落款 / 涟漪。
- **构图**：
  - 墨滴：顶点约 y=182、底部 y=708、高约 526px（占底板 824 的 63.8%），最宽处 x=322–702（380px）在 y≈544；占底板面积 16.6%。
  - 负空间白舟：桅杆线宽 26px（x=510，y 410→598，与船身融合）；小帆为圆角三角 (548,392) / (648,506) / (544,538)，r=12；船身中段厚约 56px、最窄处亦 ≥22px，桅杆与帆之间保留 ≥22px 墨色间隙。所有镂空特征均满足「负空间线宽 ≥ 22px」（1024 画布）。
  - 钴蓝点：圆心 (704,732)、直径 96px，与墨滴分离约 50px，像落款也像一滴将落未落的墨。蓝占底板 1.1%。
- **为何是墨舟**：一滴墨就是「墨」，白舟藏在墨中就是「舟」，是「墨之舟」最凝练的字面转译，也最有东方留白与印记感。
- **气质**：极简、安静、克制，记忆点强；最像 macOS 原生应用图标里那种「一个大形 + 一个小点」的构图。
- **风险**：16px 只能读出「黑色墨滴 + 蓝色小点」，舟形需 32px 起才成立，写作属性最弱（没有纸页/笔意）；负空间细桅杆在 16–24px 消失，对 `.icns` 小尺寸栅格化质量更敏感。

### 方案 C「纸页成帆」（书卷气 · 结构感 · 写作本体）

- **概念**：把「写作」与「舟」合体——下方墨黑摊开书页形成船身（两页微翘如船头船尾，中央书脊留白为船底中线）；上方立起一片略右倾的白色稿纸作帆，用钴蓝粗描边勾出纸页，帆面两条墨黑圆头短横代表稿纸行线；右上角一枚钴蓝圆点如旭日 / 落款。
- **构图**：
  - 船身：`M 230 544 C 336 570 440 594 512 606 C 584 594 688 570 794 544 C 778 626 716 694 622 710 C 578 716 446 716 402 710 C 308 694 246 626 230 544 Z`，中段厚约 106px；书脊留白线 x=512、y 626→692、宽 14px。墨占底板 10.3%。
  - 稿纸帆：圆角四边形 (430,642) / (466,288) / (666,288) / (618,642)，r=38，白面 `#FFFFFF` + 钴蓝描边 30px；底部被船身压住，形成「帆插在船里」的结构。
  - 行线：两条墨黑圆头横线，线宽 34px，y=398（长 112px）与 y=480（长 78px）。
  - 钴蓝点：圆心 (752,304)、直径 90px，距纸页右上角外缘约 35px。蓝占底板 4.6%。
- **为何是墨舟**：书页成船、稿纸成帆，直接把「写作工具」写进剪影；船 + 页 + 行线 + 一点蓝，三案里书卷气与结构感最强。
- **气质**：书卷气、清晰、有秩序，最像「作者的写作软件」。
- **风险**：元素最多，小尺寸衰减最快——16px 只能读作「黑船身 + 蓝点」，蓝框与行线要到 32px 才可见、64px 才完整；16–24px 蓝框可能糊成淡灰，需要接受「小尺寸自动简化」。

| 对比项 | A 一叶墨舟 | B 一墨藏舟 | C 纸页成帆 |
|---|---|---|---|
| 构图类型 | 具象 · 书法弧线 | 极简 · 负空间 | 书卷 · 结构 |
| 16px 读作 | 白底 + 黑船 + 蓝帆（三色域） | 墨滴 + 蓝点 | 黑船身 + 蓝点 |
| 32px 读作 | 船 + 桅杆 + 折纸帆 | 墨滴 + 负空间白舟 + 蓝点 | 船 + 蓝框稿纸 + 行线 + 蓝点 |
| 钴蓝占底板 | 5.6% | 1.1% | 4.6% |
| 墨占底板 | 8.1% | 16.6% | 10.3% |
| 写作属性 | 中（笔意 / 纸帆） | 弱（印记） | 强（书页 / 稿纸 / 行线） |
| 小尺寸风险 | 低 | 中（细桅杆消失） | 中高（蓝框与行线变淡） |

---

## 3. 推荐案：方案 A「一叶墨舟」

明确推荐 **方案 A**，理由按优先级：

1. **小尺寸唯一同时保住「舟」与「蓝」**：16px 实尺与 5× 放大可见白底、墨黑船身、钴蓝帆三块高对比色域，主剪影完整；B、C 在 16px 都退化成「黑色大形 + 小蓝点」，只有 32px 起才能读出舟的结构。macOS 图标在 Finder 列表、 Spotlight、通知、菜单栏里大量以 16–32px 出现，这是首要指标。
2. **品牌语汇最准确且不堆砌**：月牙船身一笔成舟，折纸帆一块蓝点到为止，涟漪只用两道灰弧；没有文字、没有印章、没有写实水墨噪点，与纯白界面的「纸页 + 墨字 + 一点钴蓝」完全同源。
3. **扩展与生产最稳**：造型块面大、最小特征 24px（桅杆），在 `.icns` 多尺寸缩放、Windows/Store 小方标、深色壁纸下都不易脏；B 的负空间细线、C 的 30px 描边 + 34px 行线对栅格化与缩放更敏感。
4. **C 作为「写作属性」备选**：如果产品负责人更看重「一眼是写作工具」而不是最小尺寸辨识度，C 是可交付的备选；B 更适合作为品牌图形延展（启动页、空状态插画、favicon 以外的印记）。

---

## 4. 色彩与材质规范

| 角色 | 色值 | 用途 | 约束 |
|---|---|---|---|
| 纸白 | `#FFFFFF` | squircle 底板、B 负空间白舟、C 稿纸帆面 | 底板必须纯白，不加渐变、不加纸纹噪点 |
| 墨黑 | `#1D1D1F` | A 船身/桅杆、B 墨滴、C 船身/行线 | 唯一主形色；不使用纯黑 `#000000` 填充 |
| 钴蓝 | `#0066CC` | A 折纸帆主面、B 小墨点、C 稿纸描边与圆点 | 点睛色；占底板面积 A 5.6% / B 1.1% / C 4.6%，远低于 22% 上限 |
| 折面深蓝 | `#0057B3` | 仅 A 帆右侧折面（同色系深浅） | 全图标最多 1 个辅助蓝面，用来表现折痕 |
| 中性灰 | `#D3D3D8` | 仅 A 底部两道涟漪 | 极少量，不用于主体 |
| 边界黑 | `rgba(0,0,0,0.07)` | 底板 2px 内描边（=512 逻辑 1px） | 只描在 squircle 内缘 |
| 投影黑 | `#000000` 18% / 10% | 底板外双层投影 | 见第 5 节参数 |

- **无渐变原则**：三案 SVG 与导出 PNG 内没有任何线性/径向渐变、位图纹理、噪点、发光或 3D 高光；材质感只靠「纯色块面 + 连续圆角 + 极淡描边 + 双层投影」。
- **白底边界**：纯白底板在白背景上靠 `rgba(0,0,0,0.07)` 内描边与投影立住；在深色背景（对比板与 Dock 模拟）上底板保持 `#FFFFFF`，投影自然过渡，不做反色/描边加粗特例。
- **面积实测**（1024 PNG 不透明底板像素统计）：A 白 84.9% / 墨 8.1% / 蓝 5.6%；B 白 81.7% / 墨 16.6% / 蓝 1.1%；C 白 84.5% / 墨 10.3% / 蓝 4.6%（剩余 0.6%–1.5% 为抗锯齿边界像素）。

---

## 5. macOS 图标网格与构造规范

| 项目 | 规范 |
|---|---|
| 画布 | 1024×1024，透明背景（squircle 外 alpha = 0） |
| 底板 | 824×824，居中：x=100、y=100；四边内边距 100px 供投影外扩 |
| 连续圆角近似 | 超椭圆 `|x/a|⁵ + |y/b|⁵ = 1`，a=b=412，采样 32 点后用 Catmull-Rom 转三次贝塞尔闭合；45° 处半径约为半宽的 87%，等效圆角半径 ≈185px（与 Apple 1024 模板的 824 底板 + 连续圆角观感一致）。SVG 中为 `path id="X-board-path"`，可直接调整 n 或换用 Apple 官方模板 |
| 内描边 | squircle 路径 2px 描边（512 逻辑尺寸下为 1px），颜色 `rgba(0,0,0,0.07)`，居中/内缘贴合底板，不遮主形 |
| 投影 | 两层 `feDropShadow`，均为纯黑：① 柔和环境影 dx=0、dy=22、stdDeviation=22、18%；② 接触影 dx=0、dy=5、stdDeviation=7、10%。外扩最大约 88px < 100px，确保全部落在 1024 画布内、圆角外透明 |
| 安全区 | 主形收在中心 Ø600px（半径 300px）圆内：方案 A 主形（桅杆顶 y=232、船身左 x=238、船头右 x=804、船底 y≈728）最远点距中心约 **292px < 300px**，已确认；底板内保留约 50px 呼吸边（B 墨滴距底边约 52px 为下限）。A 的两道涟漪是位于安全圆外的纯装饰，进一步弱化为 `#D3D3D8`、12px/0.72 与 10px/0.50 不透明度，不抢主形 |
| 最小特征尺寸 | A：桅杆 24px、蓝帆高约 330px；B：负空间桅杆 26px、船身中段 56px、间隙 ≥22px；C：钴蓝描边 30px、行线 34px、圆点 Ø90px、书脊缝 14px |
| 栅格化 | 每个尺寸由同一 SVG 母版在目标视口直接渲染（Chrome headless，`deviceScaleFactor=1`、`omitBackground` + 透明默认底色），不是从 1024 位图硬缩；PNG 为 8-bit RGBA |

### 小尺寸可读性

| 尺寸 | A 一叶墨舟 | B 一墨藏舟 | C 纸页成帆 |
|---|---|---|---|
| 16px | 白底 + 墨黑船身 + 钴蓝帆；三色块清晰，主剪影一眼是「帆船」 | 墨滴 + 钴蓝小点（蓝点约 1.5px，仍可见）；舟形不可辨 | 墨黑船身 + 钴蓝小点；稿纸框与行线退成很淡的竖向痕迹 |
| 24px | 同上，帆的三角更明确 | 墨滴 + 蓝点，偶见白点 | 黑船身 + 蓝点，白帆轮廓非常淡 |
| 32px | 船身、桅杆、折纸帆与折痕均可辨 | 墨滴内白色小帆与弯月船身成形，细桅杆趋弱 | 钴蓝稿纸框与两条墨黑行线可见，可读作「船 + 稿纸」 |
| 64px | 月牙弧线、船头上翘、双涟漪完整 | 帆/桅杆/船身清晰，蓝点醒目 | 描边、行线、书脊留白与蓝点全部完整 |

**如何简化**：三案共用**单一母版**，不单独维护小尺寸变体；缩小时自然丢失的只允许是装饰层（A 的涟漪与帆折面深浅在 <32px 融为一体；B 的 26px 桅杆在 <24px 融入墨滴；C 的 14px 书脊缝与 30px 蓝框在 <24px 变淡）。主形（墨黑船身/墨滴）与钴蓝点睛在所有尺寸保持在同一相对位置，保证尺寸切换不跳形。若工程师在生成 `.icns` 时发现 16px 的 B/C 蓝点过弱，只允许对 16px 单档把圆点直径放大约 8–10%，不得改动 ≥32px 的几何。

---

## 6. 当前 `src-tauri/icons/` 盘点与 `tauri.conf.json` 检查

### 6.1 现有文件（只读盘点，本轮未改动）

| 文件 | 当前尺寸 / 内容 | 替换动作 |
|---|---|---|
| `icon.png` | 512×512 | **更新**：由选定母版导出 512×512 PNG |
| `32x32.png` | 32×32 | **更新** |
| `128x128.png` | 128×128 | **更新** |
| `128x128@2x.png` | 256×256 | **更新** |
| `icon.icns` | 98,451 bytes；`iconutil -c iconset` 解包仅含 `icon_512x512.png`（ic09），即只有 512 一档 | **必须重建**：补齐完整 iconset（16–1024 共 10 文件），避免 16/32px 靠 512 硬缩 |
| `icon.ico` | 86,642 bytes；4 个条目：16×16、32×32、128×128、256×256 | **重建**：建议 16/24/32/48/64/128/256 多尺寸 ICO |
| `Square30x30Logo.png` | 30×30 | **更新**（Windows / Store） |
| `Square44x44Logo.png` | 44×44 | **更新** |
| `Square71x71Logo.png` | 71×71 | **更新** |
| `Square89x89Logo.png` | 89×89 | **更新** |
| `Square107x107Logo.png` | 107×107 | **更新** |
| `Square142x142Logo.png` | 142×142 | **更新** |
| `Square150x150Logo.png` | 150×150 | **更新** |
| `Square284x284Logo.png` | 284×284 | **更新** |
| `Square310x310Logo.png` | 310×310 | **更新** |
| `StoreLogo.png` | 50×50 | **更新** |

### 6.2 `src-tauri/tauri.conf.json` 检查

当前 `bundle.icon`（第 29–35 行）：

```json
"icon": [
  "icons/32x32.png",
  "icons/128x128.png",
  "icons/128x128@2x.png",
  "icons/icon.icns",
  "icons/icon.ico"
]
```

- 以上 5 个路径均存在；macOS 打包实际使用 `icons/icon.icns`，Windows 使用 `icons/icon.ico`。
- 建议替换时**补充** `"icons/icon.png"`（512×512，作为 Linux / 通用回退图标，也与现有 `icon.png` 资产一致）；若启用 Windows Store / MSIX 打包，再把 `Square*Logo.png` 与 `StoreLogo.png` 纳入配置或确认 Tauri CLI 默认查找规则。
- 无需改动 `productName`（墨舟）与 `identifier`（`com.inkstone.studio`）；图标替换不涉及 CSP 或窗口配置。

---

## 7. 生产与替换规范（评审通过后执行；本轮不执行）

### 7.1 macOS 产物

1. 确定选定方案（默认 A）后，以 `design/app-icon/concept-a.svg` 为唯一母版，逐尺寸直接栅格化为 8-bit RGBA PNG（透明圆角 + squircle 底板，不加白底、不裁切投影）。
2. 生成 `icon.iconset/`（10 个文件，文件名必须精确）：

| 文件名 | 像素 | 用途 |
|---|---|---|
| `icon_16x16.png` | 16×16 | Finder 列表 / 菜单栏 |
| `icon_16x16@2x.png` | 32×32 | Retina 16pt |
| `icon_32x32.png` | 32×32 | Finder / Dock 小尺寸 |
| `icon_32x32@2x.png` | 64×64 | Retina 32pt |
| `icon_128x128.png` | 128×128 | Finder / 通知 |
| `icon_128x128@2x.png` | 256×256 | Retina 128pt |
| `icon_256x256.png` | 256×256 | Dock / Launchpad |
| `icon_256x256@2x.png` | 512×512 | Retina 256pt |
| `icon_512x512.png` | 512×512 | Dock / 预览 |
| `icon_512x512@2x.png` | 1024×1024 | 母版 / Retina 512pt |

3. 生成 `.icns` 并替换相关 PNG：

```sh
iconutil -c icns icon.iconset -o src-tauri/icons/icon.icns
cp icon_512x512.png src-tauri/icons/icon.png
cp icon_32x32.png   src-tauri/icons/32x32.png
cp icon_128x128.png src-tauri/icons/128x128.png
cp icon_256x256.png src-tauri/icons/128x128@2x.png
```

4. 校验：`iconutil -c iconset src-tauri/icons/icon.icns -o /tmp/check.iconset && ls /tmp/check.iconset` 应列出 10 个文件；`sips -g pixelWidth -g pixelHeight -g hasAlpha` 确认每档尺寸与 alpha；`file src-tauri/icons/icon.icns` 应显示包含 `ic09/ic10/ic11/ic12/ic13/ic14` 等多档。

> 也可用 `npm run tauri icon design/app-icon/concept-a-1024.png` 生成全平台资产，但执行后必须复查：① macOS `icon.icns` 是否包含 16–1024 全档；② PNG 是否保留透明圆角（未被自动加底或裁掉投影）；③ `icon.ico` 是否含 16/32/48/256 等档位；不满足时以上表手工为准。

### 7.2 Windows / Store 产物

- 按 6.1 表从同一 1024 母版**逐尺寸直接渲染** `Square30x30Logo.png`、`Square44x44Logo.png`、`Square71x71Logo.png`、`Square89x89Logo.png`、`Square107x107Logo.png`、`Square142x142Logo.png`、`Square150x150Logo.png`、`Square284x284Logo.png`、`Square310x310Logo.png`、`StoreLogo.png` 与多尺寸 `icon.ico`。
- 全部沿用现有文件名与像素尺寸，保留透明背景与 squircle 圆角；若 Microsoft Store 磁贴规范要求满版底色，再单独评估是否出无投影/满版变体（本轮不做）。

### 7.3 重打应用与系统缓存验证

1. 重新构建并打包：`npm run tauri build`（或项目既有打包流程），确认产出新的 `墨舟.app`；检查 `墨舟.app/Contents/Resources/icon.icns` 与 `src-tauri/icons/icon.icns` 哈希一致。
2. 替换 `/Applications/墨舟.app`（或开发构建目录中的 `.app`），`touch 墨舟.app`。
3. 清理图标缓存（必要时逐级尝试）：
   ```sh
   killall Dock
   killall Finder
   rm -rf ~/Library/Caches/com.apple.iconservices.store   # 可能需要 sudo
   ```
   若 Dock 仍显示旧图标：注销并重新登录，或重启后再验。
4. 验证位置：Finder 图标视图与列表（16–128px）、Dock（含放大与最小化到 Dock）、Launchpad、Spotlight 结果、通知横幅、⌘Tab 切换器、Get Info 面板（应显示 1024 母版）、深色壁纸与浅色壁纸各一次。
5. 若产物签名/公证：`codesign --verify --deep --strict 墨舟.app` 并确认替换图标后重新签名。

---

## 8. 预览稿使用方式与验证记录

### 8.1 使用方式

- **评审页**：直接用浏览器离线打开 `design/app-icon.html`（无外链、无外部字体/脚本/图片，全部相对路径）。可切换 A/B/C 三案、6 档实尺尺寸（512/256/128/64/32/16）、浅色/深色背景，查看小尺寸阶梯、像素放大、Dock 模拟、构造网格、色板与占比、推荐理由与交接摘要。
- **静态图**：`design/app-icon/comparison.png`（1760×1632，浅/深双底并排 512 大图，标注推荐案）、`design/app-icon/small-sizes.png`（1760×1272，16/24/32/48/64/128 实尺阶梯 + 最近邻放大 + Dock 条）、`design/app-icon/dock-mockup.png`（1400×1154，三案分别置入浅色壁纸 Dock）。
- **母版与 PNG**：`design/app-icon/concept-{a,b,c}.svg`，以及每案 `-1024/-512/-256/-128/-64/-32/-16.png`。
- **重新生成**（可选）：`node design/app-icon/build.cjs all`（生成 SVG + 21 PNG + 3 张评审板；`build.cjs` 与 `boards.cjs` 仅写 `design/app-icon/`）。
- **自动验证**：`node design/app-icon/qa/check.cjs`，输出 `design/app-icon/qa/check.log`、`results.json` 与 6 张截图。

> 说明：`small-sizes.png` 与评审页的尺寸阶梯里，24 / 48px 两格由 SVG 在浏览器中实时栅格化（未额外导出 24/48 PNG 文件）；16 / 32 / 64 / 128 使用实际导出的 PNG，像素放大区使用 16/32/64 实际 PNG + `image-rendering: pixelated`。

### 8.2 验证记录

- 环境：macOS，本机 Google Chrome 159 headless（CDP），Node 24；自动化脚本 `design/app-icon/qa/check.cjs`。
- 结果：**24 / 24 项通过，0 失败**（详见 `design/app-icon/qa/check.log` 与 `results.json`）。覆盖：
  1. 交付物清单齐备（3 SVG + 21 PNG + 3 评审板 + 预览页 + 说明文档）。
  2. 21 张 PNG 尺寸精确（1024/512/256/128/64/32/16 × A/B/C）且均为 8-bit RGBA。
  3. 全部 21 张 PNG 四角 alpha=0、中心不透明；1024 白底板采样为精确 `#FFFFFF`。
  4. 关键色值采样：A 船身 `#1D1D1F` / 帆面 `#0066CC` / 折面 `#0057B3` / 涟漪 `#D3D3D8`；B 墨滴 `#1D1D1F` / 负空间 `#FFFFFF` / 蓝点 `#0066CC`；C 船身 `#1D1D1F` / 描边与圆点 `#0066CC` / 行线 `#1D1D1F` / 帆面 `#FFFFFF`。
  5. 16 / 32 / 64px 三案均保留墨黑主形、白底与蓝色像素（16px 蓝像素数：A 12、B 2、C 12；32px：42 / 12 / 48；64px：154 / 32 / 144）。
  6. 钴蓝面积占比 A 5.6% / B 1.1% / C 4.6%（均 < 22%）。
  7. 三张评审板尺寸：`comparison.png` 1760×1632、`small-sizes.png` 1760×1272、`dock-mockup.png` 1400×1154。
  8. 三案 SVG 结构合法：1024 viewBox、无渐变/无文字/无位图、含双层投影与 0.07 内描边；Chrome 中独立渲染成功（1024×1024、透明角、纯白底板）。
  9. 预览页：源码无 http(s)/`<link>`/`@import`/`url()`，首屏 19 个请求全部为本地 `file://`，0 外部请求；37 张图片全部加载成功；0 JS 异常 / 0 console.error。
  10. 预览页交互：三案切换、6 档尺寸实尺切换、浅/深背景切换全部生效（深色舞台 `rgb(24,24,27)`）。
  11. 1440 与 900 宽均无横向溢出；900 宽下方案切换可用且舞台容器不溢出。
  12. `src-tauri/icons/` 4 个抽样文件 SHA-1 与任务开始时一致（未被改动）。
- 截图（`design/app-icon/qa/`）：`01-board-1440.png`（评审页首屏 1440×1000）、`02-compare.png`（对比板区）、`03-small-sizes.png`（小尺寸区）、`04-dock.png`（Dock 模拟区）、`05-dark-64.png`（方案 A · 64px · 深色背景状态）、`06-narrow-900.png`（900 宽首屏）。

---

## 9. 未覆盖范围

- **未生成、未替换 `src-tauri/icons/` 下任何文件**，未生成 `.icns` / `.ico` 生产文件，未重新打包 `墨舟.app`。
- 未在真实 Tauri 应用包、真实 macOS Dock / Finder / Launchpad / 通知中心与 WKWebView 中实测（Dock 为 HTML/CSS 模拟，占位图标非 Apple 原始图标）。
- 未做深色底反色版、纸纹/纸感底板变体、B/C 的小尺寸专用变体（本轮均为单一母版）。
- 未单独导出 24px / 48px PNG 文件（评审页与阶梯图用 SVG 实时栅格化）。
- 未在 Windows 实机验证 `.ico` 与 Store 磁贴、高对比度模式；Windows 资产仅列出规范与清单。
- 未做图标动效或 App Store 营销图；Safari 兼容性未单独验证（评审页为 Chromium 离线验证）。

---

## 10. 产品负责人已确认的终稿结论（2026-12-20）

1. **选定方案 A「一叶墨舟」**：16px 三色域最稳、品牌语汇最准、生产最稳，与纯白纸页 + 胶囊界面同源。方案 B / C 仅作为评审备选，不进入生产。
2. **白底板不加纸感**：保持纯白 `#FFFFFF` + 极淡内描边 + 柔和投影，不做纸纹/噪点。
3. **只做白底单版**：不出深色底反色版，与纯白单主题一致。
4. **涟漪与安全圈（补充）**：两道涟漪可保留但务必弱化——终稿调为第一道 12px / 0.72、第二道 10px / 0.50 的 `#D3D3D8` 极淡灰弧（方案 A 母版 `concept-a.svg` 已更新）；主形（桅杆 + 船身 + 帆）最远点距画布中心约 292px，确认收在 **Ø600 安全圈**内；涟漪为安全圆外的纯装饰，不参与主形识别。

**生产交接（交工程师，按第 7 节执行）**：从终稿 `design/app-icon/concept-a.svg` 生成 `src-tauri/icons/icon.png`（512×512）与 `icon.icns`（iconset：16/32/128/256/512 的 1x 与 @2x，`iconutil -c icns`），替换 `src-tauri/icons/` 对应文件，跑通构建与 `verify:white`，重打 `墨舟.app`，清 Dock/图标缓存并做真实 Dock/Finder 显示验证后回报。

---

## 11. 交付文件清单

```
design/app-icon.html                     离线评审页（纯白风格，无外链）
design/app-icon/build.cjs                三案 SVG 生成 + 逐尺寸 PNG 栅格化
design/app-icon/boards.cjs               comparison / small-sizes / dock-mockup 生成
design/app-icon/concept-a.svg            A 一叶墨舟 1024 母版（推荐）
design/app-icon/concept-b.svg            B 一墨藏舟 1024 母版
design/app-icon/concept-c.svg            C 纸页成帆 1024 母版
design/app-icon/concept-{a,b,c}-{1024,512,256,128,64,32,16}.png   21 张透明底 PNG
design/app-icon/comparison.png           浅 / 深双底并排大图对比板（1760×1632）
design/app-icon/small-sizes.png          尺寸阶梯 + 放大检视 + Dock 条（1760×1272）
design/app-icon/dock-mockup.png          三案分别置入浅色壁纸 Dock（1400×1154）
design/app-icon/qa/check.cjs             离线自动验证脚本
design/app-icon/qa/check.log             验证日志
design/app-icon/qa/results.json          结构化验证结果
design/app-icon/qa/01-board-1440.png     评审页首屏截图
design/app-icon/qa/02-compare.png        对比板区截图
design/app-icon/qa/03-small-sizes.png    小尺寸区截图
design/app-icon/qa/04-dock.png           Dock 模拟区截图
design/app-icon/qa/05-dark-64.png        方案 A · 64px · 深色背景状态截图
design/app-icon/qa/06-narrow-900.png     900 宽首屏截图
docs/app-icon.md                         本说明
```

**边界确认**：`git status --short` 中 `src/`、`scripts/`、`package.json`、`src-tauri/`、既有 `design/` 与 `docs/` 文件均保持任务开始时状态（未新增、未修改、未还原、未提交）；本轮仅新增上列 `design/app-icon/`、`design/app-icon.html` 与 `docs/app-icon.md`；未 commit / push / 切分支。


---

## 12. 工程落地记录（实现状态追加）

- 已按第 7 节由终稿 `design/app-icon/concept-a.svg` 直接逐尺寸栅格化（无头 Chrome，`omitBackground` + 透明默认底色，`deviceScaleFactor=1`），未从位图放大；生成结果与 `design/app-icon/concept-a-{16,32,128,256,512,1024}.png` 逐像素一致。
- 已更新 `src-tauri/icons/`：`icon.png`（512×512 RGBA，四角 alpha=0，精确包含 `#FFFFFF` / `#1D1D1F` / `#0066CC` / `#0057B3`）、`icon.icns`（202,150 bytes，完整 10 档 iconset：16/16@2x/32/32@2x/128/128@2x/256/256@2x/512/512@2x）、`32x32.png`、`128x128.png`、`128x128@2x.png`（256×256）、`icon.ico`（7 档 16/24/32/48/64/128/256 PNG 条目）、`Square30x30Logo.png`、`Square44x44Logo.png`、`Square71x71Logo.png`、`Square89x89Logo.png`、`Square107x107Logo.png`、`Square142x142Logo.png`、`Square150x150Logo.png`、`Square284x284Logo.png`、`Square310x310Logo.png`、`StoreLogo.png`（均直接由同一 SVG 母版按目标尺寸渲染，8-bit RGBA）。
- `src-tauri/tauri.conf.json` 未改动（保持现有 `bundle.icon` 结构，所引用的 `32x32.png`、`128x128.png`、`128x128@2x.png`、`icon.icns`、`icon.ico` 均已更新为方案 A 版本）。
- 构建与验证：`npm run build` 通过；`npm run verify:white` 252/252 通过；`npx tauri build --ignore-version-mismatches --bundles app` 重打 `墨舟.app`（2026-12-20 20:45:21 CST）；`.app/Contents/Resources/icon.icns` 与源 `src-tauri/icons/icon.icns` SHA-256 一致（`5e712743ca4ac75f086e98d1fd01ae24086b3a863e2d326685abbf8099141375`），`Info.plist` `CFBundleIconFile = icon.icns`。
- 隔离 HOME 启动冒烟通过且未污染真实数据；已执行 `touch`、`lsregister -f` 与 `killall Dock` 刷新图标缓存，并在应用启动时截取 Dock 实屏确认显示为方案 A「一叶墨舟」新图标。

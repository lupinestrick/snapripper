import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SnapRipper - Sidebery 标签页快照智能整理工具",
  description: "本地安全解析 Sidebery 快照、树状可视化整理与 AI 标签比例分类工具",
};

const THEME_BOOT_SCRIPT = `(function(){try{var raw=localStorage.getItem("snapripper_config_storage_v9");var st=raw?(JSON.parse(raw).state||{}):{};var lightSet={"park-light":1,"everforest-light-hard":1,"everforest-light":1,"everforest-light-soft":1,"catppuccin-latte":1,"nord-snow-storm":1};var legacy={"amber-paper":"everforest-light","rose-pine-dawn":"catppuccin-latte","tokyo-night":"nord-dark","midnight":"park-dark","matcha-latte":"everforest-light","emerald-obsidian":"everforest-dark"};var rawActive=st.theme||"park-light";var active=legacy[rawActive]||rawActive;var isLight=!!lightSet[active];var root=document.documentElement;var accent=active.indexOf("catppuccin-")===0?(st.catppuccinAccent||"mauve"):active.indexOf("park-")===0?(st.parkAccent||"crimson"):active.indexOf("nord-")===0?(st.nordAccent||"default"):"mauve";root.setAttribute("data-accent",accent);root.setAttribute("data-accent-scope",accent==="default"?"default":accent.indexOf("aurora-")===0?"text":"full");root.setAttribute("data-theme",active);root.classList.remove("light","dark");root.classList.add(isLight?"light":"dark");}catch(e){}})();`;

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="zh-CN" className="light" data-theme="park-light" data-accent="crimson" data-accent-scope="full" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}

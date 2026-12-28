import type { Metadata } from "next";
import { CONFIG_STORAGE_KEY } from "@/constants/storageKeys";
import "./globals.css";

export const metadata: Metadata = {
  title: "SnapRipper - Sidebery 标签页快照智能整理工具",
  description: "本地安全解析 Sidebery 快照、树状可视化整理与 AI 标签比例分类工具",
};

const THEME_BOOT_SCRIPT = `(function(){try{var raw=localStorage.getItem("${CONFIG_STORAGE_KEY}");var st=raw?(JSON.parse(raw).state||{}):{};var lightSet={"park-light":1,"everforest-light-hard":1,"everforest-light":1,"everforest-light-soft":1,"catppuccin-latte":1,"nord-snow-storm":1,"quantum-rose-light":1,"pastel-dreams-light":1};var legacy={"amber-paper":"everforest-light","rose-pine-dawn":"catppuccin-latte","tokyo-night":"nord-dark","midnight":"park-dark","matcha-latte":"everforest-light","emerald-obsidian":"everforest-dark"};var rawActive=st.theme||"park-light";var active=legacy[rawActive]||rawActive;var isLight=!!lightSet[active];var root=document.documentElement;var accent=active.indexOf("catppuccin-")===0?(st.catppuccinAccent||"mauve"):active.indexOf("park-")===0?(st.parkAccent||"crimson"):"default";root.setAttribute("data-accent",accent);root.setAttribute("data-accent-scope",accent==="default"?"default":"full");if(active.indexOf("nord-")===0){var nf=st.nordFrostAccent||(typeof st.nordAccent==="string"&&st.nordAccent.indexOf("frost-")===0?st.nordAccent:"default");var na=st.nordAuroraAccent||(typeof st.nordAccent==="string"&&st.nordAccent.indexOf("aurora-")===0?st.nordAccent:"none");root.setAttribute("data-nord-frost",nf);root.setAttribute("data-nord-aurora",na);}if(accent==="custom"){var ch=st.parkCustomAccent||"#e93d82";root.style.setProperty("--theme-accent",ch);var cr=parseInt(ch.slice(1,3),16)/255,cg=parseInt(ch.slice(3,5),16)/255,cb=parseInt(ch.slice(5,7),16)/255;var cl=function(c){return c<=0.03928?c/12.92:Math.pow((c+0.055)/1.055,2.4)};var L=0.2126*cl(cr)+0.7152*cl(cg)+0.0722*cl(cb);var wc=1.05/(L+0.05),bc=(L+0.05)/0.05;root.style.setProperty("--theme-accent-fg",wc>=bc?"#ffffff":"#000000")}root.setAttribute("data-theme",active);root.classList.remove("light","dark");root.classList.add(isLight?"light":"dark");}catch(e){}})();`;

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

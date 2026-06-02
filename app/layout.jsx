import "./globals.css";

export const metadata = {
  title: "拼豆图案生成器",
  description: "上传普通图片，生成带行号、色号和颜色清单的拼豆图案。",
};

export default function RootLayout({ children }) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}

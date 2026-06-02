"use client";

import dynamic from "next/dynamic";

const BeadPixelApp = dynamic(() => import("../components/BeadPixelApp"), {
  ssr: false,
});

export default function Page() {
  return <BeadPixelApp />;
}

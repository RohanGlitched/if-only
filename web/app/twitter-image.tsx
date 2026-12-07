import { renderShareImage } from "./opengraph-image";

export const alt = "If Only: trade the world you believe in. Perps that only exist if it happens.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function Image() {
  return renderShareImage();
}

/** civitai.com の青いロゴ。形と色は Civitai のサイトのもの (Font Awesome には無い) */
export function CivitaiMark({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0.2 1.6 20 20" className={className} aria-hidden="true">
      <linearGradient id="civitai-inner" gradientUnits="userSpaceOnUse" x1="10.2" y1="1.6" x2="10.2" y2="21.6">
        <stop offset="0" stopColor="#1E043C" />
        <stop offset="1" stopColor="#081692" />
      </linearGradient>
      <linearGradient id="civitai-outer" gradientUnits="userSpaceOnUse" x1="10.2" y1="1.6" x2="10.2" y2="21.6">
        <stop offset="0" stopColor="#0A20C9" />
        <stop offset="1" stopColor="#1284F7" />
      </linearGradient>
      <path fill="url(#civitai-inner)" d="M1.5,6.6v10l8.7,5l8.7-5v-10l-8.7-5L1.5,6.6z" />
      <path fill="url(#civitai-outer)" d="M10.2,4.7l5.9,3.4V15l-5.9,3.4L4.2,15V8.1L10.2,4.7 M10.2,1.6l-8.7,5v10l8.7,5l8.7-5v-10C18.8,6.6,10.2,1.6,10.2,1.6z" />
      <path fill="#fff" d="M11.8,12.4l-1.7,1l-1.7-1v-1.9l1.7-1l1.7,1h2.1V9.3l-3.8-2.2L6.4,9.3v4.3l3.8,2.2l3.8-2.2v-1.2H11.8z" />
    </svg>
  );
}

"use client";
export default function Failed({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) { return <main id="main" className="oops"><h1>這一頁暫時打不開</h1><p className="soft">你的資料沒有變動。再試一次，還是不行就過幾分鐘再來。</p>{error.digest && <p className="soft small">回報問題時，請附上代碼 {error.digest}</p>}<div className="acts"><button className="btn" onClick={reset}>再試一次</button></div></main>; }

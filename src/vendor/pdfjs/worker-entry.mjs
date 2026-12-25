/** pdf.js worker 引导模块：老版本 WebView 缺少 Promise.withResolvers，补齐后再加载官方 worker。 */
if (typeof Promise.withResolvers !== 'function') {
  Promise.withResolvers = function withResolvers() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  };
}
await import('./pdf.worker.min.mjs');

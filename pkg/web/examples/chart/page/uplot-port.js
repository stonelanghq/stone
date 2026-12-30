// Port "uplot" for the chart island: draws the island's [[xs], [ys]] JSON with uPlot in the
// element the island names, and sends back a clicked point's index as a little-endian u32.
const td = new TextDecoder();

export function uplotPort(uPlot) {
  const plots = new WeakMap();
  return (el, data, send) => {
    if (!el) return;
    const series = JSON.parse(td.decode(data));
    const plot = plots.get(el);
    if (plot) return plot.setData(series);
    const opts = {
      width: el.clientWidth || 640,
      height: 260,
      scales: { x: { time: false } },
      series: [{ label: "Point" }, { label: "Value", stroke: "#2b5d86", width: 2, points: { size: 7 } }],
      hooks: {
        ready: [(u) => u.over.addEventListener("click", () => {
          if (u.cursor.idx != null) send(new Uint32Array([u.cursor.idx]));
        })],
      },
    };
    plots.set(el, new uPlot(opts, series, el));
  };
}

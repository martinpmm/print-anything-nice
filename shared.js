// Shared between the page extractor and the print view.
// Embeds from these hosts are charts/data visualisations and are kept;
// every other iframe (videos, ads, social widgets) is dropped.
(() => {
  const CHART_HOSTS = [
    'datawrapper.dwcdn.net', 'dwcdn.net', 'datawrapper.de',
    'flourish.studio', 'flo.uri.sh',
    'infogram.com',
    'public.tableau.com',
    'plotly.com', 'plot.ly',
    'observablehq.com',
    'ourworldindata.org',
    'docs.google.com',
    'datastudio.google.com', 'lookerstudio.google.com',
    'app.powerbi.com',
    'everviz.com', 'cloud.highcharts.com',
    'statista.com',
    'fred.stlouisfed.org',
    'tradingeconomics.com',
    'knightlab.com',
    'vega.github.io',
  ];

  function isChartEmbed(src) {
    try {
      const u = new URL(src, location.href);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
      const h = u.hostname.toLowerCase();
      if (CHART_HOSTS.some((d) => h === d || h.endsWith('.' + d))) return true;
      return /\/(charts?|graphs?|graphics|datawrapper|infographics?|interactives?|dataviz|visuali[sz]ations?)(\/|$|\.|-)/i.test(u.pathname);
    } catch {
      return false;
    }
  }

  globalThis.PrintCleanShared = { isChartEmbed };
})();

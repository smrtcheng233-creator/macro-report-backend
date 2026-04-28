const TAVILY_API_KEY = process.env.TAVILY_API_KEY;

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization"
};

const CATEGORY_CONFIG = {
  macro: {
    label: "宏观",
    queryBuilder: (target, time) =>
      `${time} 中国 宏观经济 货币政策 财政政策 经济形势 金融机构 战略规划 ${target}`
  },
  industry: {
    label: "行业",
    queryBuilder: (target, time) =>
      `${time} 银行业 发展趋势 净息差 竞争格局 数字化转型 轻资本转型 ${target}`
  },
  region: {
    label: "区域",
    queryBuilder: (target, time) =>
      `${time} ${target} 所在地 区域经济 省市规划 产业政策 重点项目 金融支持`
  },
  regulation: {
    label: "监管",
    queryBuilder: (target, time) =>
      `${time} 金融监管 银行业监管 五篇大文章 风险防控 合规经营 ${target}`
  }
};

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json; charset=utf-8"
    }
  });
}

function cleanText(text = "") {
  return String(text)
    .replace(/\r/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function truncate(text = "", maxLength = 3500) {
  const cleaned = cleanText(text);
  if (cleaned.length <= maxLength) return cleaned;
  return cleaned.slice(0, maxLength) + "\n\n【内容过长，已截断】";
}

async function tavilySearch(query) {
  if (!TAVILY_API_KEY) {
    throw new Error("Missing TAVILY_API_KEY");
  }

  const response = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${TAVILY_API_KEY}`
    },
    body: JSON.stringify({
      query,
      search_depth: "basic",
      max_results: 4,
      include_answer: false,
      include_raw_content: true,
      include_images: false
    })
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Tavily search failed: ${response.status} ${errorText}`);
  }

  return response.json();
}

async function readUrlWithJina(url) {
  try {
    const targetUrl = url.startsWith("http://") || url.startsWith("https://")
      ? url
      : `https://${url}`;

    const readerUrl = `https://r.jina.ai/${targetUrl}`;

    const response = await fetch(readerUrl, {
      method: "GET",
      headers: {
        "Accept": "text/plain"
      }
    });

    if (!response.ok) {
      return "";
    }

    const text = await response.text();
    return truncate(text, 2500);
  } catch (error) {
    return "";
  }
}

async function fetchCategory(categoryKey, targetEntity, timeHorizon) {
  const config = CATEGORY_CONFIG[categoryKey];
  const query = config.queryBuilder(targetEntity, timeHorizon);

  const searchData = await tavilySearch(query);
  const results = Array.isArray(searchData.results) ? searchData.results : [];
  const topResults = results.slice(0, 3);

  const formattedResults = await Promise.all(
    topResults.map(async (item, index) => {
      const title = item.title || `资料${index + 1}`;
      const url = item.url || "";
      const snippet = item.content || "";
      let rawContent = item.raw_content || "";

      if (!rawContent && url) {
        rawContent = await readUrlWithJina(url);
      }

      const finalContent = truncate(
        rawContent || snippet || "未能抓取到正文，请人工打开URL核验。",
        3000
      );

      return `【资料${index + 1}】
标题：${title}
URL：${url}

正文/摘要：
${finalContent}`;
    })
  );

  if (formattedResults.length === 0) {
    return `【${config.label}资料库】
未搜索到有效资料，请人工补充。`;
  }

  return `【${config.label}资料库】
搜索关键词：${query}

${formattedResults.join("\n\n------------------------------\n\n")}`;
}

export default async function handler(request) {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: CORS_HEADERS
    });
  }

  if (request.method !== "POST") {
    return jsonResponse({ error: "Only POST is allowed" }, 405);
  }

  try {
    const body = await request.json();
    const targetEntity = cleanText(body.targetEntity);
    const timeHorizon = cleanText(body.timeHorizon);

    if (!targetEntity || !timeHorizon) {
      return jsonResponse({
        error: "targetEntity and timeHorizon are required"
      }, 400);
    }

    const [macro, industry, region, regulation] = await Promise.all([
      fetchCategory("macro", targetEntity, timeHorizon),
      fetchCategory("industry", targetEntity, timeHorizon),
      fetchCategory("region", targetEntity, timeHorizon),
      fetchCategory("regulation", targetEntity, timeHorizon)
    ]);

    return jsonResponse({
      macro,
      industry,
      region,
      regulation
    });
  } catch (error) {
    console.error(error);

    return jsonResponse({
      error: "Failed to fetch materials",
      detail: error.message
    }, 500);
  }
}
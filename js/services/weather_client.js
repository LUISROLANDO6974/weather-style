/* =====================================================================
 * services/weather_client.js — 날씨 API (Open-Meteo, 인증키 없음)
 *   (파이썬 버전 services/weather_client.py 와 같은 요청·같은 변환)
 *
 * 요청 1번에 '현재 날씨 + 오늘~10일 뒤 일별 예보'를 모두 받고, 같은 지역은 10분 동안 다시 씁니다.
 * 착용 기록용 '어제·오늘 시간별 날씨'(getHourly)는 따로 한 번 요청합니다 (아침·점심·저녁 시각의 날씨를 찾기 위해).
 * ===================================================================== */
(function () {
  "use strict";
  const WS = (globalThis.WS = globalThis.WS || {});
  const cfg = WS.config;
  const C = WS.constants;

  const CURRENT_VARS = ["temperature_2m", "apparent_temperature", "relative_humidity_2m",
    "precipitation", "weather_code", "wind_speed_10m"];
  const DAILY_VARS = ["weather_code", "temperature_2m_max", "temperature_2m_min",
    "precipitation_probability_max", "precipitation_sum"];
  const HOURLY_VARS = ["temperature_2m", "apparent_temperature", "relative_humidity_2m", "wind_speed_10m", "weather_code"];
  const WEEKDAYS_KO = "월화수목금토일";

  const toFloat = (v) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));

  /** WMO 날씨 코드 → '🌧️ 비'. 비어 있으면 '-', 표에 없으면 '코드 N' */
  function weatherCodeText(code) {
    if (code === null || code === undefined || Number.isNaN(Number(code))) return "-";
    const hit = C.WMO_WEATHER[Number(code)];
    return hit ? `${hit[0]} ${hit[1]}` : `코드 ${code}`;
  }

  const fmtTime = (v) => (v ? String(v).replace("T", " ") : "-");

  function parseCurrent(data) {
    const cur = data.current || {};
    if (!Object.keys(cur).length) throw new Error("응답에 현재 날씨 데이터가 없습니다.");
    const todayProbs = (data.daily || {}).precipitation_probability_max || [null];
    return {
      time: fmtTime(cur.time),
      temp: toFloat(cur.temperature_2m),
      feelsLike: toFloat(cur.apparent_temperature),
      humidity: toFloat(cur.relative_humidity_2m),
      wind: toFloat(cur.wind_speed_10m),          // m/s
      precip: toFloat(cur.precipitation),
      weather: weatherCodeText(cur.weather_code),
      weatherCode: toFloat(cur.weather_code),
      rainProbToday: toFloat(todayProbs[0]),
    };
  }

  /** 일별 예보 → [{날짜, 요일, 최저기온, 최고기온, 날씨, 강수확률, 강수량}] */
  function parseDaily(data) {
    const daily = data.daily || {};
    const dates = daily.time || [];
    const col = (name) => dates.map((_, i) => toFloat((daily[name] || [])[i]));
    const codes = (daily.weather_code || []);
    const tmin = col("temperature_2m_min"), tmax = col("temperature_2m_max");
    const prob = col("precipitation_probability_max"), sum = col("precipitation_sum");
    return dates.map((d, i) => {
      const [y, m, dd] = d.split("-").map(Number);
      const wd = (new Date(Date.UTC(y, m - 1, dd)).getUTCDay() + 6) % 7;   // 월=0
      return {
        "날짜": d, "요일": WEEKDAYS_KO[wd],
        "최저기온": tmin[i], "최고기온": tmax[i],
        "날씨": weatherCodeText(codes[i]),
        "강수확률": prob[i] === null ? null : Math.round(prob[i]),
        "강수량": sum[i],
      };
    });
  }

  const cache = new Map();   // "lat,lon" → { at, data }

  class WeatherClient {
    constructor({ cacheSec = cfg.WEATHER_CACHE_SEC, fetchImpl = (...a) => fetch(...a) } = {}) {
      this.cacheSec = cacheSec;
      this.fetchImpl = fetchImpl;
      this.sourceName = cfg.WEATHER_SOURCE_NAME;
      this.sourceUrl = cfg.WEATHER_SOURCE_URL;
    }

    static buildParams(lat, lon) {
      return {
        latitude: Number(lat).toFixed(4), longitude: Number(lon).toFixed(4),
        current: CURRENT_VARS.join(","), daily: DAILY_VARS.join(","),
        timezone: cfg.WEATHER_TIMEZONE, forecast_days: String(cfg.FORECAST_DAYS),
        wind_speed_unit: "ms",
      };
    }

    async fetch(lat, lon) {
      const key = `${Number(lat).toFixed(4)},${Number(lon).toFixed(4)}`;
      const saved = cache.get(key);
      if (saved && Date.now() - saved.at < this.cacheSec * 1000) return saved.data;

      const url = `${cfg.WEATHER_API_URL}?${new URLSearchParams(WeatherClient.buildParams(lat, lon))}`;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), cfg.WEATHER_TIMEOUT_SEC * 1000);
      let res;
      try {
        res = await this.fetchImpl(url, { signal: ctrl.signal });
      } catch (e) {
        throw new Error(`날씨 서버(${this.sourceName})에 연결하지 못했습니다. 인터넷 연결을 확인하세요.`);
      } finally {
        clearTimeout(timer);
      }
      let data = null;
      try { data = await res.json(); } catch (e) { /* 아래에서 처리 */ }
      if (!res.ok || !data || data.error) {
        throw new Error(`날씨 조회 실패 (HTTP ${res.status}): ${(data && data.reason) || ""}`);
      }
      data._fetchedAt = WS.services.images ? WS.services.images.localIsoSeconds().replace("T", " ") : "";
      cache.set(key, { at: Date.now(), data });
      return data;
    }

    async getCurrent(lat, lon) { return parseCurrent(await this.fetch(lat, lon)); }

    /** 오늘 기준 firstDay ~ lastDay 일 뒤 구간 */
    async getDailyForecast(lat, lon, firstDay = 0, lastDay = cfg.FORECAST_DAYS - 1) {
      const data = await this.fetch(lat, lon);
      const rows = parseDaily(data).slice(firstDay, lastDay + 1);
      rows.fetchedAt = data._fetchedAt;
      return rows;
    }

    /**
     * 지난 며칠 ~ 오늘의 시간별 날씨 (Open-Meteo 'hourly' 그대로: { time:[…], temperature_2m:[…], … })
     * @param {{pastDays?:number}} opts 오늘 전 며칠까지 받을지 (기본 1 = 어제·오늘, 최대 92)
     */
    async getHourly(lat, lon, { pastDays = 1 } = {}) {
      pastDays = Math.max(1, Math.min(92, Math.ceil(pastDays)));
      const key = `hourly:${pastDays}:${Number(lat).toFixed(4)},${Number(lon).toFixed(4)}`;
      const saved = cache.get(key);
      if (saved && Date.now() - saved.at < this.cacheSec * 1000) return saved.data;
      const params = {
        latitude: Number(lat).toFixed(4), longitude: Number(lon).toFixed(4),
        hourly: HOURLY_VARS.join(","), timezone: cfg.WEATHER_TIMEZONE, past_days: String(pastDays), forecast_days: "1", wind_speed_unit: "ms",
      };
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), cfg.WEATHER_TIMEOUT_SEC * 1000);
      let res, data = null;
      try {
        res = await this.fetchImpl(`${cfg.WEATHER_API_URL}?${new URLSearchParams(params)}`, { signal: ctrl.signal });
        data = await res.json();
      } catch (e) {
        throw new Error(`시간별 날씨를 받지 못했습니다 (${this.sourceName}).`);
      } finally {
        clearTimeout(timer);
      }
      if (!res.ok || !data || data.error || !data.hourly) throw new Error(`시간별 날씨 조회 실패 (HTTP ${res.status})`);
      cache.set(key, { at: Date.now(), data: data.hourly });
      return data.hourly;
    }

    static clearCache() { cache.clear(); }
  }

  WS.services.weather = { WeatherClient, parseCurrent, parseDaily, weatherCodeText, CURRENT_VARS, DAILY_VARS, HOURLY_VARS };
})();

// node 에서 core 파일을 브라우저와 같은 순서로 불러옵니다. (화면·인터넷 없이 테스트하기 위함)
const path = require("path");
const ROOT = path.join(__dirname, "..", "js");
for (const f of ["constants.js", "core/weather_logic.js", "core/outfit.js", "core/colors_shopping.js",
  "core/ai_logic.js", "core/md5.js", "core/feedback.js", "core/comfort.js", "core/visual.js", "core/drive_meta.js", "core/insight.js", "core/scenes.js", "core/phone_import.js", "core/chat_agent.js", "core/validation.js", "core/item_judge.js", "core/answer_kit.js", "core/intent_router.js", "core/personal_color.js", "core/sample_wardrobe.js"]) require(path.join(ROOT, f));
module.exports = globalThis.WS;

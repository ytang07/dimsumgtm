import { defineConnector } from "./define";
import { analyticsOutput, hasCookie, readLimits, RECORD_GUIDE } from "./shared";

export const rednote = defineConnector({
  id: "rednote",
  name: "Rednote",
  kind: "site",
  domains: ["xiaohongshu.com"],
  modes: ["browser", "desktop"],
  defaultMode: "browser",
  auth: {
    loginUrl: "https://creator.xiaohongshu.com/login",
    homeUrl: "https://creator.xiaohongshu.com/",
    accountKind: "creator",
    async checkSignedIn(page) {
      const onLogin = /\/login/.test(page.url());
      const cookie = await hasCookie(page, "https://creator.xiaohongshu.com", ["access-token-creator.xiaohongshu.com", "galaxy_creator_session_id", "web_session"]);
      const loginForm = await page
        .evaluate(() => !!document.querySelector('input[placeholder*="手机号"], input[type="password"]'))
        .catch(() => false);
      return { signedIn: !onLogin && !loginForm && cookie };
    },
  },
  limits: readLimits,
  capabilities: {
    "analytics.read": {
      access: "read",
      startUrls: () => ["https://creator.xiaohongshu.com/"],
      playbook: `This is the Rednote (小红书) creator center. The page is in Chinese. Useful labels:
粉丝数 / 粉丝 = followers, 新增粉丝 = new followers, 观看 / 浏览 / 阅读 = views, 曝光 = impressions,
点赞 = likes, 收藏 = saves, 评论 = comments, 分享 = shares, 笔记 = note (post), 数据中心 / 数据看板 = data center, 笔记管理 = note manager, 发布时间 = publish date.
1. From the home page, read the follower count and any account totals (record the account item). The data center (数据中心) shows totals for a period; use 近30天 (last 30 days) when offered and set windowDays 30.
2. Open the note list (笔记管理 or the content data page) to see each note's title/text, publish date, and counts. The externalId is the note id from its link or from the row; the url should be the note's link (https://www.xiaohongshu.com/explore/<id>) when shown.
3. Video notes are format "video"; image notes with several images are "carousel", one image "image".
4. Scroll or page through older notes. Labels like 收藏 are numbers to read; never click buttons that would change anything.
${RECORD_GUIDE}`,
      output: analyticsOutput,
      allowTypeInto: [],
    },
  },
});

/** Only route a question after parsing a date. Titles are data, not navigation. */
export function isCalendarIntent(
  text: string,
  remainingTerms: string,
): boolean {
  const outside = text.replace(
    /《[^》]*》|〈[^〉]*〉|「[^」]*」|“[^”]*”|"[^"]*"/gu,
    " ",
  );
  // A named document or meeting record often contains a calendar noun itself.
  // Keep it in search even when dateQuery stripped 日程 or 安排 from the terms.
  if (
    /(?:文档|记录|纪要|发布说明|版本|原理|检索|文献|说明书|使用说明|系统说明|功能介绍|写了什么|如何使用|为什么|\b(?:documents?|minutes|release notes|manual|documentation)\b)/i.test(
      outside,
    )
  )
    return false;
  const hasTitles = outside !== text;
  if (!hasTitles && !remainingTerms.trim()) return true;
  if (
    /(?:日程|日历|行程|事项|待办|安排|预约|提醒|\b(?:calendar|agenda|schedule|appointments?)\b)/i.test(
      outside,
    )
  )
    return true;
  if (
    /如何/.test(outside) ||
    (hasTitles && /查找|搜索|阅读|书名/.test(outside))
  )
    return false;
  return /(?:会议|开会|评审|面试|培训|活动|\bmeetings?\b)/i.test(outside);
}

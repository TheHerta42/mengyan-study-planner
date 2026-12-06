function needsControlVariables(question) {
  const comparingConditions=/控制变量|保持.{0,5}(相同|不变)|改变.{0,4}(一项|一个).{0,3}(因素|条件)/u.test(question);
  const judgingResults=/实验|试验|比较|对比|数据|观察|结论|原因|因果|判断|解释/u.test(question);
  const rainComparison=/(雨水桶|接雨|雨量|雨水)/u.test(question) && /水位|遮挡|屋檐|露天|归因|因果|不同条件/u.test(question);
  const drawingConclusion=/(实验|试验).{0,50}(数据|观察|结果).{0,50}(推断|得出|归因|支持|说明|结论)/su.test(question);
  return ((comparingConditions || rainComparison) && judgingResults) || drawingConclusion;
}

export function questionQuery(question,fallback) {
  return needsControlVariables(question) ? '控制变量法 实验数据 怎样得出结论' : fallback;
}

export function readingRecommendation(question,title) {
  if (!question || !title) return null;
  if (/控制变量|变量控制|单一变量|单因素实验/u.test(title) && needsControlVariables(question)) {
    const difficulty=/屋檐|遮挡/u.test(question) && /雨量|降雨量/u.test(question)
      ? '本题要区分遮挡变化和雨量对观察结果的影响。'
      : '本题要从实验观察得出结论，需要区分哪些条件改变了、哪些应当保持相同。';
    return {method:'control-variables',reason:difficulty+'这篇的题名谈到控制变量，可作为这个问题的阅读出处。'};
  }
  if (/分母|百分比|百分率|比例比较/u.test(title) && /比例|分母|百分比|报名率|合格率|通过率/u.test(question)) {
    return {method:'check-denominator',reason:'本题要比较比例，需要弄清各组总数。题名涉及比例或分母，可用来练习核对比较的基数。'};
  }
  if (/竞争性解释|替代解释|比较.{0,6}解释|区分.{0,6}解释/u.test(title) && /不同.{0,3}解释|另一种解释|两种.{0,4}解释/u.test(question)) {
    return {method:'compare-explanations',reason:'本题有两种解释需要区分。题名涉及解释之间的比较，可用来练习寻找两种说法作出不同预测的地方。'};
  }
  return null;
}

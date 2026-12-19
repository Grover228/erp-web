// Keep input validation in sync with the nullable asset assessment constraint.
export function parseAssetAssessment({ value, date, note }) {
  const amount = value.trim().replace(",", ".");
  const caption = note.trim();
  if (!amount && !date && !caption) {
    return { assessed_resale_value: null, assessment_date: null, assessment_note: null };
  }
  if (!amount || !date) {
    throw new Error("Укажи и сумму текущей оценки, и дату. Если оценки нет, оставь все три поля пустыми.");
  }
  if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(amount)) {
    throw new Error("Текущая оценка должна быть неотрицательной суммой, не более двух знаков после запятой.");
  }
  const day = new Date(date + "T00:00:00Z");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith("0000") ||
      !Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== date) {
    throw new Error("Проверь дату текущей оценки.");
  }
  if ([...caption].length > 300) {
    throw new Error("Примечание к оценке должно быть не длиннее 300 символов.");
  }
  return {
    assessed_resale_value: Number(amount),
    assessment_date: date,
    assessment_note: caption || null,
  };
}

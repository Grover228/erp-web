import type { ErpThemePreference } from "./erpTheme";

const options: { value: ErpThemePreference; label: string; icon: string }[] = [
  { value: "light", label: "Светлая", icon: "☀" },
  { value: "dark", label: "Тёмная", icon: "☾" },
  { value: "system", label: "Система", icon: "◐" },
];

export default function ErpThemeSelector({ preference, onChoose }: {
  preference: ErpThemePreference;
  onChoose: (theme: ErpThemePreference) => void;
}) {
  return (
    <fieldset className="erp-theme-picker">
      <legend>Тема интерфейса</legend>
      <div className="erp-theme-options">
        {options.map(option => (
          <label key={option.value} className="erp-theme-option">
            <input type="radio" name="erp-theme" value={option.value}
              checked={preference === option.value} onChange={() => onChoose(option.value)} />
            <span aria-hidden="true">{option.icon}</span><span>{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

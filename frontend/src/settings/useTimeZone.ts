import { useOutletContext } from "react-router-dom";

export type TimeZoneSettings = {
  timeZone: string;
  ready: boolean;
  saveTimeZone: (value: string) => Promise<void>;
};

export function useTimeZone() {
  return useOutletContext<TimeZoneSettings>();
}

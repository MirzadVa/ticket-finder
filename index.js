import axios from "axios";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALERT_DATA_FILE = path.join(__dirname, "../alerts.json");
const DISCORD_WEBHOOK_URL = process.env.DISCORD_WEBHOOK_URL;

const headers = {
  "Content-Type": "application/json",
  "User-Agent": "Mozilla/5.0",
  Origin: "https://www.flypgs.com",
  Referer: "https://www.flypgs.com/",
  Accept: "application/json, text/plain, */*",
};

const convertToTRY = async (eurAmount) => {
  try {
    const res = await axios.get(
      "https://api.frankfurter.app/latest?from=EUR&to=TRY"
    );
    const rate = res.data.rates.TRY;
    return (eurAmount * rate).toFixed(2);
  } catch (error) {
    console.error("Currency conversion failed:", error.message);
    return null;
  }
};

function formatDateEU(dateStr) {
  const [year, month, day] = dateStr.split("-");
  return `${day}.${month}.${year}`;
}

function loadAlertData() {
  try {
    return JSON.parse(fs.readFileSync(ALERT_DATA_FILE, "utf-8"));
  } catch {
    return {};
  }
}

function saveAlertData(data) {
  fs.writeFileSync(ALERT_DATA_FILE, JSON.stringify(data, null, 2), "utf-8");
}

async function sendDiscordMessage(content) {
  try {
    await axios.post(DISCORD_WEBHOOK_URL, { content });
    console.log("📨 Message sent to Discord.");
  } catch (error) {
    console.error("❌ Discord message error:", error.message);
  }
}

function getDatesInRange(startDate, endDate) {
  const dates = [];
  let current = new Date(startDate);
  while (current <= endDate) {
    const iso = current.toISOString().split("T")[0];
    dates.push(iso);
    current.setDate(current.getDate() + 1);
  }
  return dates;
}

async function fetchFlightsForRange(startDate, endDate) {
  const dates = getDatesInRange(startDate, endDate);
  const allFlights = [];

  for (const date of dates) {
    const data = {
      depPort: "SJJ",
      arrPort: "SAW",
      flightDate: date,
      currency: "EUR",
    };

    try {
      const res = await axios.post(
        "https://www.flypgs.com/apint/cheapfare/flight-calender-prices",
        data,
        { headers }
      );

      console.log("res", res.data);

      let calendar = res.data.cheapFareFlightCalenderModelList;
      if (!calendar || !Array.isArray(calendar)) {
        calendar = res.data.flightCalenderModelList;
        if (!calendar || !Array.isArray(calendar)) continue;
      }

      for (const month of calendar) {
        const validDays = month.days.filter(
          (d) => d.availFlightMessage !== "NO_FARE" && d.cheapFare?.amount > 0
        );
        for (const day of validDays) {
          if (day.flightDate === date) {
            const priceTRY = await convertToTRY(day.cheapFare.amount);
            allFlights.push({
              date: day.flightDate,
              price: day.cheapFare.amount,
              priceTRY,
              from: month.depPort,
              to: month.arrPort,
            });
          }
        }
      }
    } catch (error) {
      console.error(`⚠️ Error fetching for ${date}:`, error.message);
    }
  }

  return allFlights;
}

async function main() {
  const now = new Date();
  const start = new Date();
  start.setDate(start.getDate() + 1); // Sutra
  const end = new Date("2025-09-15");

  const flights = await fetchFlightsForRange(start, end);
  const alerted = loadAlertData();
  const nowStr = now.toLocaleString("en-GB");

  let alertsToSend = [];
  let allPricesText = `📅 **Update as of ${nowStr}**`;

  for (const f of flights) {
    if (f.price <= 60 && alerted[f.date] !== f.price) {
      alertsToSend.push(
        `🚨 Low fare ${formatDateEU(f.date)}: ${f.price} EUR (${
          f.priceTRY
        } TRY) (${f.from} → ${f.to})`
      );
      alerted[f.date] = f.price;
    }
  }

  if (alertsToSend.length) {
    const msg = `@here\n${alertsToSend.join("\n")}\n\n${allPricesText}`;
    await sendDiscordMessage(msg);
    saveAlertData(alerted);
    console.log(`📤 Alerts sent. [${nowStr}]`);
  } else {
    console.log(`✅ No new low fares found. [${nowStr}]`);
  }
}

main();
setInterval(main, 10 * 60 * 1000); // svakih 10 minuta

const fs = require('fs/promises');
const path = require('path');
const dotenv = require('dotenv');
const OpenAI = require('openai');

dotenv.config();

const ORDERS_FILE = path.join(__dirname, 'orders.json');
const OPENWEATHER_API_KEY = process.env.OPENWEATHER_API_KEY;
const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const OPENAI_MODEL = process.env.OPENAI_MODEL || 'gpt-4.1-mini';

if (!OPENWEATHER_API_KEY) {
  console.error('Missing OPENWEATHER_API_KEY in .env');
  process.exit(1);
}

const openai = OPENAI_API_KEY ? new OpenAI({ apiKey: OPENAI_API_KEY }) : null;

async function readOrders() {
  const raw = await fs.readFile(ORDERS_FILE, 'utf-8');
  return JSON.parse(raw);
}

async function writeOrders(orders) {
  await fs.writeFile(ORDERS_FILE, JSON.stringify(orders, null, 2));
}

async function fetchWeather(city) {
  const url = `https://api.openweathermap.org/data/2.5/weather?q=${encodeURIComponent(city)}&appid=${OPENWEATHER_API_KEY}`;

  try {
    const response = await fetch(url);
    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.message || 'Weather API request failed');
    }

    return {
      city,
      success: true,
      main: data.weather?.[0]?.main || 'Unknown',
      description: data.weather?.[0]?.description || 'Unknown weather'
    };
  } catch (error) {
    console.error(`Weather fetch failed for ${city}: ${error.message}`);
    return {
      city,
      success: false,
      error: error.message
    };
  }
}

function shouldDelay(weatherMain) {
  const delayedStatuses = new Set(['Rain', 'Snow', 'Extreme']);
  return delayedStatuses.has(weatherMain);
}

async function generateApology(customer, city, weatherMain, weatherDescription) {
  if (!openai) {
    return `Hi ${customer}, your order to ${city} is delayed due to ${weatherDescription || weatherMain}. We appreciate your patience.`;
  }

  const prompt = `Write one short customer apology message for an order delay caused by weather. Mention the customer's name, city, and weather condition. Keep it professional, human, and under 35 words.\n\nCustomer: ${customer}\nCity: ${city}\nWeather main: ${weatherMain}\nWeather description: ${weatherDescription}`;

  try {
    const completion = await openai.chat.completions.create({
      model: OPENAI_MODEL,
      messages: [
        {
          role: 'system',
          content: 'You write short professional customer service messages.'
        },
        {
          role: 'user',
          content: prompt
        }
      ],
      temperature: 0.4
    });

    return completion.choices?.[0]?.message?.content?.trim() ||
      `Hi ${customer}, your order to ${city} is delayed due to ${weatherDescription || weatherMain}. We appreciate your patience.`;
  } catch (error) {
    console.error(`AI message generation failed for ${customer}: ${error.message}`);
    return `Hi ${customer}, your order to ${city} is delayed due to ${weatherDescription || weatherMain}. We appreciate your patience.`;
  }
}

async function processOrders() {
  const orders = await readOrders();

  const weatherResults = await Promise.allSettled(
    orders.map(order => fetchWeather(order.city))
  );

  const finalOrders = [];

  for (let index = 0; index < orders.length; index += 1) {
    const order = { ...orders[index] };
    const result = weatherResults[index];

    if (result.status !== 'fulfilled') {
      console.error(`Unexpected failure for ${order.city}: ${result.reason}`);
      finalOrders.push(order);
      continue;
    }

    const weather = result.value;

    if (!weather.success) {
      order.error = weather.error;
      finalOrders.push(order);
      continue;
    }

    order.weather_main = weather.main;
    order.weather_description = weather.description;

    if (shouldDelay(weather.main)) {
      order.status = 'Delayed';
      order.apology_message = await generateApology(
        order.customer,
        order.city,
        weather.main,
        weather.description
      );
    }

    finalOrders.push(order);
  }

  await writeOrders(finalOrders);
  console.log('orders.json updated successfully');
}

processOrders().catch(error => {
  console.error('Script failed:', error.message);
  process.exit(1);
});

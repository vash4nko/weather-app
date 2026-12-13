'use strict';
const cityForm = document.querySelector('#city-form');
const coordsForm = document.querySelector('#coords-form');
const widgets = document.querySelector('#widgets');
const matches = document.querySelector('#matches');
const status = document.querySelector('#status');
const template = document.querySelector('#widget-template');
const forecastApi = 'https://api.open-meteo.com/v1/forecast';
const geoApi = 'https://geocoding-api.open-meteo.com/v1/search';
const locations = new Map();
const pending = new Set();

function showStatus(message = '', error = false) {
    status.textContent = message;
    status.classList.toggle('error', error);
}

function validateCity(value) {
    const city = value.trim();
    if (city.length < 2 || !/^[\p{L}\p{M}\d\s.,'’()-]+$/u.test(city) || !/\p{L}/u.test(city)) {
        throw new Error('Введите корректное название города (от 2 символов).');
    }
    return city;
}

function parseCoordinate(value, limit, label) {
    const normalized = value.trim().replace(',', '.');
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)) {
        throw new Error(`${label}: введите число.`);
    }
    const number = Number(normalized);
    if (!Number.isFinite(number) || Math.abs(number) > limit) {
        throw new Error(`${label}: допустимый диапазон от −${limit} до ${limit}.`);
    }
    return number;
}

async function getJson(url, params) {
    const response = await fetch(`${url}?${new URLSearchParams(params)}`);
    if (!response.ok) throw new Error(`Ошибка сервиса (${response.status}). Повторите позже.`);
    const data = await response.json();
    if (data.error) throw new Error('Сервис не смог обработать запрос.');
    return data;
}

async function findCities(city) {
    const data = await getJson(geoApi, {name: city, count: 6, language: 'ru', format: 'json'});
    if (!data.results?.length) throw new Error('Город не найден. Проверьте название.');
    return data.results.map(item => ({
        name: [item.name, item.admin1 !== item.name ? item.admin1 : '', item.country].filter(Boolean).join(', '),
        lat: item.latitude,
        lon: item.longitude
    }));
}

function loadWeather(location) {
    return getJson(forecastApi, {
        latitude: location.lat, longitude: location.lon, timezone: 'auto',
        current: 'temperature_2m,relative_humidity_2m,apparent_temperature,is_day,weather_code,wind_speed_10m,surface_pressure',
        daily: 'weather_code,temperature_2m_max,temperature_2m_min',
        forecast_days: 3, wind_speed_unit: 'ms'
    });
}

function weatherInfo(code, day = true) {
    if (code === 0) return day ? ['Ясно', 'sun'] : ['Ясная ночь', 'night'];
    if (code === 1) return ['Преимущественно ясно', day ? 'sun' : 'night'];
    if (code <= 3) return ['Облачно', 'cloud'];
    if (code === 45 || code === 48) return ['Туман', 'fog'];
    if ([71, 73, 75, 77, 85, 86].includes(code)) return ['Снег', 'snow'];
    if (code >= 95) return ['Гроза', 'storm'];
    if (code >= 51 && code <= 82) return ['Дождь', 'rain'];
    return ['Нет описания', 'cloud'];
}

function field(card, name) {
    return card.querySelector(`[data-field="${name}"]`);
}

function setText(card, name, value) {
    field(card, name).textContent = value;
}

function formatNumber(value, unit, digits = 0) {
    return Number.isFinite(value) ? `${value.toFixed(digits)}${unit}` : '—';
}

function renderForecast(card, daily) {
    const container = field(card, 'forecast');
    container.replaceChildren();
    daily.time.forEach((date, index) => {
        const box = document.createElement('div');
        const label = document.createElement('span');
        const temperature = document.createElement('strong');
        const condition = document.createElement('span');
        label.textContent = new Date(`${date}T12:00:00`).toLocaleDateString('ru-RU', {weekday:'short', day:'numeric', month:'short'});
        temperature.textContent = `${formatNumber(daily.temperature_2m_max[index], '°')} / ${formatNumber(daily.temperature_2m_min[index], '°')}`;
        condition.textContent = weatherInfo(daily.weather_code[index])[0];
        box.append(label, temperature, condition);
        container.append(box);
    });
}

function renderWeather(card, data) {
    const now = data.current;
    const [description, icon] = weatherInfo(now.weather_code, now.is_day === 1);
    card.dataset.theme = icon;
    const image = field(card, 'image');
    image.src = `icons/${icon}.svg`;
    image.alt = description;
    setText(card, 'temperature', formatNumber(now.temperature_2m, '°C'));
    setText(card, 'description', description);
    setText(card, 'time', `Местное время данных: ${now.time.replace('T', ' ')} (${data.timezone})`);
    setText(card, 'feels', formatNumber(now.apparent_temperature, '°C'));
    setText(card, 'humidity', formatNumber(now.relative_humidity_2m, '%'));
    setText(card, 'wind', formatNumber(now.wind_speed_10m, ' м/с', 1));
    setText(card, 'pressure', formatNumber(now.surface_pressure, ' гПа'));
    setText(card, 'updated', 'Данные обновлены');
    renderForecast(card, data.daily);
}

function renderMap(card, {lat, lon}) {
    const mapLat = Math.max(-85.05, Math.min(85.05, lat));
    const bounds = [Math.max(-180, lon - .12), Math.max(-85.051, mapLat - .08),
        Math.min(180, lon + .12), Math.min(85.051, mapLat + .08)];
    const params = new URLSearchParams({bbox: bounds.join(','), layer: 'mapnik', marker: `${mapLat},${lon}`});
    card.querySelector('iframe').src = `https://www.openstreetmap.org/export/embed.html?${params}`;
    card.querySelector('.map-link').href = `https://www.openstreetmap.org/?mlat=${mapLat}&mlon=${lon}#map=12/${mapLat}/${lon}`;
    if (mapLat !== lat) card.querySelector('.map-link').textContent = 'Карта: предел проекции ±85,05°';
}

function updateCount() {
    document.querySelector('#count').textContent = `Виджетов: ${locations.size}`;
    document.body.classList.toggle('has-widgets', locations.size > 0);
}

function locationKey(location) {
    return `${location.lat.toFixed(5)},${location.lon.toFixed(5)}`;
}

async function refreshCard(card, location) {
    const button = card.querySelector('.refresh');
    button.disabled = true;
    try {
        renderWeather(card, await loadWeather(location));
    } catch (error) {
        setText(card, 'updated', `Не удалось обновить: ${error.message}`);
    } finally {
        button.disabled = false;
    }
}

function createCard(location, data, key) {
    const card = template.content.firstElementChild.cloneNode(true);
    setText(card, 'name', location.name);
    setText(card, 'coordinates', `${location.lat.toFixed(4)}°, ${location.lon.toFixed(4)}°`);
    renderWeather(card, data);
    renderMap(card, location);
    card.querySelector('.remove').addEventListener('click', () => {
        locations.delete(key);
        card.remove();
        updateCount();
    });
    card.querySelector('.refresh').addEventListener('click', () => refreshCard(card, location));
    return card;
}

async function addLocation(location) {
    const key = locationKey(location);
    if (locations.has(key) || pending.has(key)) throw new Error('Этот виджет уже добавлен или загружается.');
    pending.add(key);
    try {
        const data = await loadWeather(location);
        const card = createCard(location, data, key);
        locations.set(key, location);
        widgets.append(card);
        updateCount();
        showStatus();
    } finally {
        pending.delete(key);
    }
}

async function performAction(button, action) {
    button.disabled = true;
    showStatus('Загрузка…');
    try {
        await action();
    } catch (error) {
        showStatus(error.message === 'Failed to fetch' ? 'Нет связи с сервисом. Проверьте интернет.' : error.message, true);
    } finally {
        button.disabled = false;
    }
}

function showMatches(results) {
    matches.replaceChildren();
    matches.hidden = false;
    showStatus('Выберите нужный город:');
    for (const location of results) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = location.name;
        button.addEventListener('click', () => performAction(button, async () => {
            await addLocation(location);
            matches.hidden = true;
        }));
        matches.append(button);
    }
}

function handleCity(event) {
    event.preventDefault();
    matches.hidden = true;
    performAction(cityForm.querySelector('button'), async () => {
        const city = validateCity(document.querySelector('#city').value);
        const results = await findCities(city);
        if (results.length === 1) await addLocation(results[0]);
        else showMatches(results);
    });
}

function handleCoordinates(event) {
    event.preventDefault();
    performAction(coordsForm.querySelector('button'), async () => {
        const lat = parseCoordinate(document.querySelector('#latitude').value, 90, 'Широта');
        const lon = parseCoordinate(document.querySelector('#longitude').value, 180, 'Долгота');
        await addLocation({lat, lon, name: `Точка ${lat.toFixed(2)}°, ${lon.toFixed(2)}°`});
    });
}

function init() {
    cityForm.addEventListener('submit', handleCity);
    coordsForm.addEventListener('submit', handleCoordinates);
    updateCount();
}

init();

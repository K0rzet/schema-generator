import { useState } from 'react';

const CODEX_DIAGRAM_PACK_PROMPT = `Ты Codex внутри репозитория проекта. Твоя задача — по моему описанию и контексту проекта самостоятельно определить, какие диаграммы нужны, сгенерировать diagram-pack.json и сохранить изображения.

Что сделать:
1. Изучи проект: package.json, README, src, prisma/schema.prisma, backend/frontend точки входа, роуты, сервисы, модели, бизнес-процессы.
2. Определи минимальный, но достаточный комплект диаграмм:
   - ERD, если есть данные/модели/БД.
   - C4 Container, если есть архитектура приложения, сервисы, фронтенд, БД, внешние интеграции.
   - UML Sequence для ключевых сценариев пользователя или API.
   - BPMN 2.0 для бизнес-процессов с ролями/дорожками.
   - Блок-схемы для алгоритмов, проверок, пайплайнов или сложной логики.
3. Не добавляй координаты. Описывай элементы простым JSON/schema.prisma, редактор сам строит сетку.
4. Сохрани файл generated-diagrams/diagram-pack.json.
5. Запусти:
   npm run diagrams:save -- generated-diagrams/diagram-pack.json
6. Проверь, что появились SVG-файлы в generated-diagrams/images.

Формат diagram-pack.json:
{
  "projectName": "Название проекта",
  "summary": "Краткое описание проекта",
  "outputDir": "generated-diagrams",
  "erd": {
    "title": "ERD",
    "schema": "model User {\\n  id Int @id @default(autoincrement())\\n}"
  },
  "c4": [
    {
      "title": "C4: контейнеры",
      "description": "Что показывает диаграмма",
      "system": { "id": "system", "name": "Система", "type": "Software System" },
      "people": [{ "id": "user", "name": "Пользователь", "description": "Использует систему", "kind": "person" }],
      "containers": [{ "id": "web", "name": "Web App", "technology": "React", "description": "UI", "kind": "container" }],
      "externalSystems": [],
      "relationships": [{ "from": "user", "to": "web", "label": "Использует", "technology": "HTTPS" }]
    }
  ],
  "sequence": [
    {
      "title": "UML Sequence: ключевой сценарий",
      "participants": [{ "id": "user", "name": "Пользователь", "kind": "actor" }],
      "messages": [{ "from": "user", "to": "app", "label": "Выполняет действие", "type": "sync" }],
      "fragments": [],
      "sequences": []
    }
  ],
  "bpmn": [
    {
      "title": "BPMN: бизнес-процесс",
      "pool": { "id": "process", "name": "Процесс", "lanes": [{ "id": "role", "name": "Роль" }] },
      "nodes": [{ "id": "start", "name": "Старт", "type": "startEvent", "lane": "role", "order": 1 }],
      "flows": []
    }
  ],
  "flowcharts": [
    {
      "title": "Блок-схема: алгоритм",
      "nodes": [{ "id": "start", "type": "start", "label": "Начало" }],
      "edges": []
    }
  ]
}

Правила качества:
- Не генерируй диаграммы ради количества: каждая должна объяснять отдельный аспект проекта.
- Названия и подписи пиши на русском.
- Для sequence выделяй большие сценарии в sequences[], чтобы их можно было смотреть отдельно и в ref-обзоре.
- Для BPMN используй lanes как роли/системы, а order как порядок слева направо.
- Для ERD соблюдай Prisma relation syntax: FK на стороне владельца связи, @unique для 1:1.
- После сохранения diagram-pack.json обязательно запусти скрипт экспорта и перечисли созданные файлы.`;

const PACK_EXAMPLE = `{
  "projectName": "Learning Platform",
  "summary": "Платформа уроков, тестов и AI-оценки ответов.",
  "outputDir": "generated-diagrams",
  "erd": {
    "title": "ERD: учебная платформа",
    "schema": "model User {\\n  id Int @id @default(autoincrement())\\n  email String @unique\\n  attempts TestAttempt[]\\n}\\n\\nmodel TestAttempt {\\n  id Int @id @default(autoincrement())\\n  userId Int\\n  user User @relation(fields: [userId], references: [id])\\n}"
  },
  "c4": [],
  "sequence": [],
  "bpmn": [],
  "flowcharts": []
}`;

const HUMAN_FLOW = `Что делаешь ты:

Вариант A — хочешь диаграммы для этого проекта:
1. Остаёшься в этом чате Codex.
2. Пишешь: "Сгенерируй diagram-pack для этого проекта, сохрани изображения".
3. Добавляешь контекст: для кого диаграммы, какие сценарии важны, нужен ли максимум деталей или обзор.
4. Codex сам анализирует файлы проекта, создаёт generated-diagrams/diagram-pack.json и запускает экспорт.
5. Забираешь готовые SVG из generated-diagrams/images.

Вариант B — хочешь диаграммы для другого проекта:
1. Открываешь нужный проект в Codex.
2. Устанавливаешь этот генератор/скрипт в проект или копируешь туда scripts/save-diagram-pack.mjs и npm script diagrams:save.
3. Открываешь вкладку "Codex пакет" на сайте.
4. Копируешь промпт "Готовый промпт для Codex".
5. Вставляешь его в Codex в том другом проекте и дописываешь свой контекст.
6. Codex генерирует diagram-pack.json и сохраняет изображения.

Что писать в своём контексте:
- что это за проект;
- какие роли пользователей есть;
- какие главные пользовательские сценарии;
- какие интеграции/БД/очереди/AI-сервисы важны;
- какие диаграммы точно нужны или точно не нужны;
- язык подписей и уровень детализации.`;

export default function CodexDiagramPackPage() {
  const [copied, setCopied] = useState(false);

  const copyPrompt = () => {
    navigator.clipboard.writeText(CODEX_DIAGRAM_PACK_PROMPT).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  return (
    <div className="c4-workspace codex-pack-page">
      <aside className="c4-sidebar" style={{ width: 420 }}>
        <div className="sidebar-header">
          <h1 className="app-title">Codex пакет</h1>
        </div>
        <div className="sidebar-body c4-editor-body">
          <div className="c4-panel">
            <div className="control-header"><span className="control-label">Что делает человек</span></div>
            <ol className="c4-instr-steps">
              <li>Открывает проект в Codex, где нужно получить документацию.</li>
              <li>Копирует промпт справа.</li>
              <li>Вставляет промпт в Codex и добавляет свой контекст: цель, роли, важные сценарии, нужный уровень детализации.</li>
              <li>Просит Codex: <strong>сгенерировать diagram-pack и сохранить изображения</strong>.</li>
              <li>После выполнения открывает папку <code>generated-diagrams/images</code> и использует SVG-файлы.</li>
            </ol>
          </div>
          <div className="c4-panel">
            <div className="control-header"><span className="control-label">Что делает Codex</span></div>
            <ol className="c4-instr-steps">
              <li>Читает кодовую базу, README, схемы БД, роуты, сервисы и бизнес-логику.</li>
              <li>Выбирает нужные типы диаграмм: ERD, C4, UML Sequence, BPMN, блок-схемы.</li>
              <li>Codex создаст <code>generated-diagrams/diagram-pack.json</code>.</li>
              <li>Codex запустит <code>npm run diagrams:save -- generated-diagrams/diagram-pack.json</code>.</li>
              <li>Изображения появятся в <code>generated-diagrams/images</code>.</li>
            </ol>
          </div>
          <div className="c4-panel">
            <div className="control-header"><span className="control-label">Команда</span></div>
            <pre className="c4-instr-code">npm run diagrams:save -- generated-diagrams/diagram-pack.json</pre>
          </div>
          <div className="c4-json-guide">
            <strong>Важно</strong>
            <p>Браузерная версия не может сама читать чужой репозиторий. Это делает Codex в workspace: он анализирует файлы, пишет diagram-pack и запускает экспорт.</p>
          </div>
        </div>
      </aside>

      <main className="c4-canvas-wrap codex-pack-main">
        <div className="codex-pack-content">
          <section className="c4-panel">
            <h2 className="c4-instr-h3">Флоу работы</h2>
            <pre className="c4-instr-code codex-pack-prompt">{HUMAN_FLOW}</pre>
          </section>

          <section className="c4-panel">
            <div className="c4-instr-section-header">
              <h2 className="c4-instr-h3">Готовый промпт для Codex</h2>
              <button type="button" className="btn btn-primary c4-copy-btn" onClick={copyPrompt}>{copied ? '✓ Скопировано' : 'Копировать'}</button>
            </div>
            <pre className="c4-instr-code codex-pack-prompt">{CODEX_DIAGRAM_PACK_PROMPT}</pre>
          </section>

          <section className="c4-panel">
            <h2 className="c4-instr-h3">Минимальный пример diagram-pack.json</h2>
            <pre className="c4-instr-code codex-pack-prompt">{PACK_EXAMPLE}</pre>
          </section>
        </div>
      </main>
    </div>
  );
}

.PHONY: up down install migrate seed dev
up:
	docker compose up -d
down:
	docker compose down
install:
	npm install
migrate:
	npm run db:generate --workspace @krikbuzz/api
	npm run db:migrate --workspace @krikbuzz/api -- --name init
seed:
	npm run db:seed --workspace @krikbuzz/api
dev:
	npm run dev

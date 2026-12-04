CREATE TABLE "watch_order" (
	"list" text NOT NULL,
	"symbol" text NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "watch_order_list_symbol_pk" PRIMARY KEY("list","symbol")
);

import { createNutritionReferenceSearch } from '../../nutritionReference/nutritionReferenceSearch';
import type { NutritionReferenceSqlValue } from '../../nutritionReference/nutritionReferenceQuery';
import { withManualNutritionSimilarity } from '../../nutritionReference/manualNutritionReferenceSearch';
import { foodSearchName } from '../../nutritionReference/foodSearchName';
import { reuseStatements } from '../../../test-support/reusedSqliteStatements';

type PackagedFoodFixtureRow = readonly [
  code: string,
  name: string,
  manufacturer: number | null,
  kcal: number | null,
  kind?: number,
  foodWeight?: string | null,
  servingReference?: string,
  representativeId?: number,
  categoryId?: number,
  dietaryFiber?: number | null,
  nutrientBasisId?: number,
];

export function localPackagedFoodReference(
  spicyName = '매운새우깡',
  before: readonly PackagedFoodFixtureRow[] = [],
) {
  const { DatabaseSync } = require('node:sqlite') as {
    DatabaseSync: new (path: string) => {
      exec(sql: string): void;
      close(): void;
      prepare(sql: string): {
        all(
          ...parameters: NutritionReferenceSqlValue[]
        ): Record<string, unknown>[];
        run(...parameters: NutritionReferenceSqlValue[]): void;
      };
    };
  };
  const db = new DatabaseSync(':memory:');
  const prepare = reuseStatements(db);
  db.exec(`
    CREATE TABLE metadata(key TEXT, value TEXT);
    INSERT INTO metadata VALUES ('schemaVersion','1'),('dataVersion','kr-food-2099-01-01'),('indexMode','trigram');
    CREATE TABLE label(id INTEGER PRIMARY KEY, text TEXT, search_text TEXT);
    INSERT INTO label VALUES (1,'(주)농심','농심'),(2,'100g',''),(3,'합성회사','합성회사'),(4,'다른회사','다른회사'),(5,'푸른샘','푸른샘'),(6,'달빛뜰','달빛뜰'),(7,'요구르트','요구르트'),(8,'유가공품','유가공품'),(9,'빙그레','빙그레'),(10,'서울우유','서울우유'),(11,'(주)빙그레김해공장','빙그레김해공장'),(12,'서울우유협동조합','서울우유협동조합'),(13,'(주)빙그레','빙그레'),(14,'액상커피','액상커피'),(15,'음료류','음료류'),(16,'100ml','');
    INSERT INTO label VALUES (17,'광동제약주식회사','광동제약주식회사'),(18,'젤리류','젤리류');
    CREATE TABLE food(
      id INTEGER PRIMARY KEY, code TEXT, kind INTEGER, name TEXT, search_name TEXT,
      serving_reference TEXT, food_weight TEXT, energy_kcal INTEGER, carbohydrate_g INTEGER,
      protein_g INTEGER, fat_g INTEGER, sugars_g INTEGER, dietary_fiber_g INTEGER,
      sodium_mg INTEGER, cholesterol_mg INTEGER, saturated_fat_g INTEGER,
      trans_fat_g INTEGER, created_on INTEGER, representative_id INTEGER,
      category_id INTEGER, manufacturer_id INTEGER, source_id INTEGER, nutrient_basis_id INTEGER
    );
    CREATE INDEX food_search_name ON food(search_name);
    CREATE INDEX food_manufacturer ON food(manufacturer_id);
    CREATE INDEX label_search_text ON label(search_text);
    CREATE VIRTUAL TABLE food_trigram USING fts5(search_name,content='',tokenize='trigram',detail=none,columnsize=0);
  `);
  const rows: readonly PackagedFoodFixtureRow[] = [
    ...before,
    ['wrong-flavor', '포테토칩 스위트콘맛', 1, 60500],
    ['potato-cheese', '포테토칩 트리플치즈맛', 1, 61000],
    ['potato-pasta', '포테토칩 라자냐맛', 1, 56500],
    ['potato-kimchi', '포테토칩 김치라면맛', 1, 55500],
    ['potato-soup', '포테토칩 콘스프맛', 1, 61700],
    ['potato-mayo', '포테토칩 마요네즈맛', 1, 53500],
    ['potato-original', '포테토칩 오리지널', 1, 50000],
    ['shrimp-spicy', spicyName, 1, 58000],
    ['shrimp', '새우깡', 1, 49500],
    ['corn-branded', '콘스낵', 3, 47000],
    ['other-processed', '별빛크런치', 3, 40000],
    ['divided-first', '달빛크런치', 3, 30000],
    ['divided-other', '달빛크런치', 4, 50000],
    ['blue-spring-original', '푸른샘 딸기 요구르트', 5, 9000],
    ['blue-spring-zero', '푸른샘 딸기 제로 요구르트', 5, 5500],
    ['other-spring', '달빛뜰 딸기 요구르트', 6, 6500],
    ['other-food', '푸른샘 딸기 요구르트맛 젤리', 5, 24000],
  ];
  for (const [
    code,
    name,
    manufacturer,
    kcal,
    kind = 2,
    weight = '125g',
    serving = '30g',
    representativeId = null,
    categoryId = null,
    dietaryFiber = null,
    nutrientBasisId = 2,
  ] of rows) {
    prepare(
      `INSERT INTO food
      (code,kind,name,search_name,manufacturer_id,nutrient_basis_id,serving_reference,food_weight,energy_kcal,representative_id,category_id,dietary_fiber_g)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      code,
      kind,
      name,
      foodSearchName(name),
      manufacturer,
      nutrientBasisId,
      serving,
      weight,
      kcal,
      representativeId,
      categoryId,
      dietaryFiber,
    );
  }
  db.exec(
    'INSERT INTO food_trigram(rowid,search_name) SELECT id,search_name FROM food',
  );
  return {
    open: async () => {
      const executor = {
        execute: async (
          sql: string,
          parameters: NutritionReferenceSqlValue[] = [],
        ) => ({
          rows: prepare(sql).all(...parameters),
        }),
      };
      return withManualNutritionSimilarity(
        executor,
        await createNutritionReferenceSearch(executor),
      );
    },
    close: () => db.close(),
  };
}

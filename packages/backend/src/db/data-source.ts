import { DataSource } from 'typeorm';
import { config } from '../config';
import * as entities from './entities';
import { InitialSchema1788000000000 } from './migrations/1788000000000-InitialSchema';
import { AddCreditsRemaining1790000000000 } from './migrations/1790000000000-AddCreditsRemaining';
import { AddApiTokens1791000000000 } from './migrations/1791000000000-AddApiTokens';
import { AddWebhooks1792000000000 } from './migrations/1792000000000-AddWebhooks';
import { AddRecipeShareAndImportStatus1793000000000 } from './migrations/1793000000000-AddRecipeShareAndImportStatus';
import { AddIngredientOriginalText1794000000000 } from './migrations/1794000000000-AddIngredientOriginalText';
import { AddImportReview1795000000000 } from './migrations/1795000000000-AddImportReview';
import { AddShoppingItemSources1796000000000 } from './migrations/1796000000000-AddShoppingItemSources';
import { AddPantryFlagAndCategoryOrder1797000000000 } from './migrations/1797000000000-AddPantryFlagAndCategoryOrder';
import { AddRecipeShareLimits1798000000000 } from './migrations/1798000000000-AddRecipeShareLimits';
import { AddApiTokenScope1799000000000 } from './migrations/1799000000000-AddApiTokenScope';
import { DropWebhookDeliveryPayload1799100000000 } from './migrations/1799100000000-DropWebhookDeliveryPayload';
import { AddDefaultLandingPage1800000000000 } from './migrations/1800000000000-AddDefaultLandingPage';
import { AddRecipeCuisine1801000000000 } from './migrations/1801000000000-AddRecipeCuisine';

export const AppDataSource = new DataSource({
  type: 'better-sqlite3',
  database: config.database.path,
  synchronize: false, // Schema is built/upgraded by migrations on startup
  migrationsRun: true,
  logging: config.env === 'development',
  entities: Object.values(entities),
  migrations: [
    InitialSchema1788000000000,
    AddCreditsRemaining1790000000000,
    AddApiTokens1791000000000,
    AddWebhooks1792000000000,
    AddRecipeShareAndImportStatus1793000000000,
    AddIngredientOriginalText1794000000000,
    AddImportReview1795000000000,
    AddShoppingItemSources1796000000000,
    AddPantryFlagAndCategoryOrder1797000000000,
    AddRecipeShareLimits1798000000000,
    AddApiTokenScope1799000000000,
    DropWebhookDeliveryPayload1799100000000,
    AddDefaultLandingPage1800000000000,
    AddRecipeCuisine1801000000000,
  ],
  subscribers: [],
});

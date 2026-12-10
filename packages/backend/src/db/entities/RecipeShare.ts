import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { Recipe } from './Recipe';
import { User } from './User';

/**
 * Public recipe share link - issue #29.
 *
 * The base table (id, token, recipeId, user_id, accessLevel, expiresAt,
 * created_at, recipe_id FK) ships in migration 1793000000000 and must not be
 * edited; maxAccesses, accessCount, and revokedAt are added by
 * 1798000000000-AddRecipeShareLimits.
 *
 * `accessLevel` is a dormant shipped column; the product currently only
 * creates 'public' links (the issue scopes sharing to public links).
 */
@Entity('recipe_shares')
export class RecipeShare {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  /** 256-bit random token; unguessable, so enumeration of the guest route is infeasible */
  @Column('varchar', { unique: true })
  token!: string;

  /** Plain copy of the recipe id (shipped alongside the recipe_id FK column) */
  @Column('varchar', { name: 'recipeId' })
  recipeId!: string;

  @Column('varchar', { name: 'user_id' })
  userId!: string;

  @Column('varchar', { name: 'accessLevel', default: 'public' })
  accessLevel!: string;

  @Column('datetime', { name: 'expiresAt', nullable: true })
  expiresAt?: Date;

  /** Optional view limit; null means unlimited - issue #29 */
  @Column('int', { name: 'maxAccesses', nullable: true })
  maxAccesses?: number;

  /** Successful guest views so far; counted against maxAccesses - issue #29 */
  @Column('int', { name: 'accessCount', default: 0 })
  accessCount!: number;

  /** Soft-revoke timestamp; revoked links stop working immediately - issue #29 */
  @Column('datetime', { name: 'revokedAt', nullable: true })
  revokedAt?: Date;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @ManyToOne(() => Recipe, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'recipe_id' })
  recipe!: Recipe;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user!: User;
}
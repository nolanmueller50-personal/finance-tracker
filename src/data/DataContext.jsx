import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { check, fetchAll, supabase } from '../lib/supabase.js';
import { DEFAULT_CATEGORIES } from '../lib/finance.js';
import { merchantKey, normalizeDescription } from '../lib/merchant.js';

const DataContext = createContext(null);
export const useData = () => useContext(DataContext);

/**
 * Loads the small lists every page needs (categories, accounts, rules, budget,
 * settings) once, and offers helpers to change them.
 */
export function DataProvider({ session, children }) {
  const userId = session.user.id;
  const [state, setState] = useState({ loading: true, error: '', categories: [], accounts: [], rules: [], budgetItems: [], settings: null });

  const load = useCallback(async () => {
    try {
      let categories = check(await supabase.from('categories').select('*').order('sort_order').order('name'));
      if (categories.length === 0) {
        // First visit: start with a standard set of categories.
        await supabase.from('categories').insert(DEFAULT_CATEGORIES.map((c) => ({ ...c, user_id: userId })));
        categories = check(await supabase.from('categories').select('*').order('sort_order').order('name'));
      }
      let settings = check(await supabase.from('settings').select('*').maybeSingle());
      if (!settings) {
        // No retirement goal until the person sets one (Settings).
        await supabase.from('settings').insert({ user_id: userId, retirement_goal: 0 });
        settings = check(await supabase.from('settings').select('*').maybeSingle());
      }
      const [accounts, rules, budgetItems] = await Promise.all([
        supabase.from('accounts').select('*').order('sort_order').order('name').then(check),
        fetchAll(() => supabase.from('category_rules').select('*').order('pattern').order('id')),
        supabase.from('budget_items').select('*').order('sort_order').order('name').then(check),
      ]);
      setState({ loading: false, error: '', categories, accounts, rules, budgetItems, settings });
    } catch (e) {
      setState((s) => ({ ...s, loading: false, error: e.message }));
    }
  }, [userId]);

  useEffect(() => { load(); }, [load]);

  /**
   * After someone picks a category for a transaction: remember it as a rule for
   * that merchant, and fill in other uncategorized transactions from the same
   * merchant. Returns { count, undo } where undo() puts those others back.
   */
  const rememberCategory = useCallback(async ({ id, description, payee, category_id }) => {
    const pattern = merchantKey(description);
    const none = { count: 0, undo: async () => {} };
    if (!pattern || !category_id) return none;
    check(await supabase.from('category_rules').upsert(
      { user_id: userId, pattern, payee: payee || '', category_id },
      { onConflict: 'user_id,pattern' },
    ));
    const open = await fetchAll(() => supabase.from('transactions').select('id, description, payee').is('category_id', null).order('id'));
    const matches = open.filter((t) => t.id !== id && normalizeDescription(t.description).includes(pattern));
    const blank = matches.filter((t) => !t.payee).map((t) => t.id);
    const named = matches.filter((t) => t.payee).map((t) => t.id);
    if (blank.length) check(await supabase.from('transactions').update({ category_id, payee: payee || '' }).in('id', blank));
    if (named.length) check(await supabase.from('transactions').update({ category_id }).in('id', named));
    const rules = await fetchAll(() => supabase.from('category_rules').select('*').order('pattern').order('id'));
    setState((s) => ({ ...s, rules }));
    if (!matches.length) return none;
    const undo = async () => {
      if (blank.length) check(await supabase.from('transactions').update({ category_id: null, payee: '' }).in('id', blank));
      if (named.length) check(await supabase.from('transactions').update({ category_id: null }).in('id', named));
    };
    return { count: matches.length, undo };
  }, [userId]);

  const value = useMemo(() => {
    const categoriesById = new Map(state.categories.map((c) => [c.id, c]));
    return { ...state, userId, session, reload: load, rememberCategory, categoriesById };
  }, [state, userId, session, load, rememberCategory]);

  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}

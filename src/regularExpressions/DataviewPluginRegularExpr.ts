interface TaskFormatRegularExpr {
	priorityRegex: RegExp;
	startDateRegex: RegExp;
	createdDateRegex: RegExp;
	scheduledDateRegex: RegExp;
	dueDateRegex: RegExp;
	doneDateRegex: RegExp;
	cancelledDateRegex: RegExp;
	recurrenceRegex: RegExp;
	onCompletionRegex: RegExp;
	dependsOnRegex: RegExp;
	idRegex: RegExp;
	timeRegex: RegExp;
	reminderRegex: RegExp;
}
export interface DefaultDataviewSymbols {
	TaskFormatRegularExpr: TaskFormatRegularExpr;
	TaskFormatRegularExprGlobal: TaskFormatRegularExpr;
}

/**
 * A symbol map for Dataview plugin tasks properties.
 * Uses emojis to concisely convey meaning
 */
export const DATAVIEW_PLUGIN_DEFAULT_SYMBOLS: DefaultDataviewSymbols = {
	TaskFormatRegularExpr: {
		priorityRegex: /\[priority::\s*(\d+)\]/,
		startDateRegex: /\[start::\s*([^[\]]+?)\s*\]/,
		createdDateRegex: /\[created::\s*([^[\]]+?)\s*\]/,
		scheduledDateRegex: /\[scheduled::\s*([^[\]]+?)\s*\]/,
		dueDateRegex: /\[due::\s*([^[\]]+?)\s*\]/,
		doneDateRegex: /\[completion::\s*(.*?)\]/,
		cancelledDateRegex: /\[cancelled::\s*([^[\]]+?)\s*\]/,
		recurrenceRegex: /\[recurring::\s*(.*?)\]/,
		onCompletionRegex: /\[onCompletion::\s*(.*?)\]/,
		dependsOnRegex: /\[dependsOn::\s*(.*?)\]/,
		idRegex: /\[id::\s*(.*?)\]/,
		timeRegex: /\[time::\s*(.*?)\]/,
		reminderRegex: /\[reminder::\s*(.*?)\]/,
	},
	TaskFormatRegularExprGlobal: {
		priorityRegex: /\[priority::\s*\d+\]/g,
		startDateRegex: /\[start::\s*([^[\]]+?)\s*\]/g,
		createdDateRegex: /\[created::\s*([^[\]]+?)\s*\]/g,
		scheduledDateRegex: /\[scheduled::\s*([^[\]]+?)\s*\]/g,
		dueDateRegex: /\[due::\s*([^[\]]+?)\s*\]/g,
		doneDateRegex: /\[completion::\s*(.*?)\]/g,
		cancelledDateRegex: /\[cancelled::\s*([^[\]]+?)\s*\]/g,
		recurrenceRegex: /\[recurring::.*?\]/g,
		onCompletionRegex: /\[onCompletion::.*?\]/g,
		dependsOnRegex: /\[dependsOn::\s*([^\]]+)\]/g,
		idRegex: /\[id::\s*(\d+)\s*\]/g,
		timeRegex: /\[time::.*?\]/g,
		reminderRegex: /\[reminder::.*?\]/g,
	},
} as const;
